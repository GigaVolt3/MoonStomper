export function initializeGuideSchemas(db) {
  const schemaSql = `
    CREATE TABLE IF NOT EXISTS guide_pages (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      content TEXT NOT NULL,
      content_blocks TEXT,
      page_type TEXT DEFAULT 'standard',
      tags TEXT DEFAULT '',
      game_version TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      metadata TEXT,
      version INTEGER DEFAULT 1,
      sort_order INTEGER DEFAULT 0,
      status TEXT DEFAULT 'published',
      locked INTEGER DEFAULT 0,
      needs_update INTEGER DEFAULT 0,
      last_verified_at INTEGER,
      last_verified_by TEXT,
      patch_version TEXT DEFAULT '',
      created_by TEXT,
      created_by_name TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_changes (
      id TEXT PRIMARY KEY,
      guide_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      old_content TEXT,
      new_content TEXT,
      new_content_blocks TEXT,
      new_title TEXT,
      new_category TEXT,
      new_tags TEXT,
      new_game_version TEXT,
      new_summary TEXT,
      change_reason TEXT,
      status TEXT NOT NULL,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      moderator_notes TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_versions (
      id TEXT PRIMARY KEY,
      guide_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      snapshot_blocks TEXT,
      changed_by TEXT NOT NULL,
      changed_by_id TEXT DEFAULT '',
      approved_by TEXT,
      reason TEXT,
      game_version TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_contributors (
      user_id TEXT NOT NULL,
      page_id TEXT NOT NULL,
      approved_changes INTEGER DEFAULT 0,
      rejected_changes INTEGER DEFAULT 0,
      total_edits INTEGER DEFAULT 0,
      last_edit_time INTEGER,
      PRIMARY KEY (user_id, page_id)
    );

    CREATE TABLE IF NOT EXISTS wiki_categories (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      icon TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_comments (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      content TEXT NOT NULL,
      parent_id TEXT,
      type TEXT DEFAULT 'comment',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS wiki_page_locks (
      page_id TEXT PRIMARY KEY,
      locked_by TEXT NOT NULL,
      locked_at INTEGER NOT NULL,
      reason TEXT DEFAULT '',
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS wiki_user_roles (
      user_id TEXT NOT NULL,
      wiki_role TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      granted_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, wiki_role)
    );

    CREATE TABLE IF NOT EXISTS wiki_media (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      url TEXT NOT NULL,
      mime_type TEXT DEFAULT 'image/png',
      size_bytes INTEGER DEFAULT 0,
      uploaded_by TEXT DEFAULT 'unknown',
      alt_text TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_page_relations (
      id TEXT PRIMARY KEY,
      from_page_id TEXT NOT NULL,
      to_page_id TEXT NOT NULL,
      relation_type TEXT NOT NULL,
      metadata TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_templates (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      layout TEXT NOT NULL,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_page_reactions (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reaction TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(page_id, user_id, reaction),
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS wiki_knowledge_entities (
      id TEXT PRIMARY KEY,
      canonical_name TEXT UNIQUE NOT NULL,
      entity_type TEXT NOT NULL,
      category TEXT DEFAULT 'General',
      page_id TEXT,
      block_id TEXT,
      attributes_json TEXT NOT NULL DEFAULT '{}',
      aliases_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (page_id) REFERENCES guide_pages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_image_cache (
      id TEXT PRIMARY KEY,
      phash TEXT UNIQUE NOT NULL,
      attachment_id TEXT,
      file_name TEXT,
      mime_type TEXT,
      extracted_data_json TEXT NOT NULL,
      confidence REAL DEFAULT 1.0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_knowledge_observations (
      id TEXT PRIMARY KEY,
      entity_name TEXT NOT NULL,
      field_name TEXT NOT NULL,
      observed_value TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'user_text',
      source_user_id TEXT NOT NULL,
      source_message_id TEXT,
      channel_id TEXT,
      evidence_ref TEXT,
      confidence REAL DEFAULT 0.5,
      occurrence_count INTEGER DEFAULT 1,
      status TEXT DEFAULT 'accumulating',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_knowledge_proposals (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      entity_id TEXT,
      field_target TEXT NOT NULL,
      current_value TEXT NOT NULL,
      proposed_value TEXT NOT NULL,
      change_type TEXT NOT NULL DEFAULT 'stat_update',
      reason TEXT NOT NULL,
      evidence_type TEXT NOT NULL DEFAULT 'screenshot_verified',
      evidence_payload TEXT NOT NULL DEFAULT '{}',
      ai_confidence REAL NOT NULL DEFAULT 0.9,
      evidence_strength TEXT DEFAULT 'HIGH',
      status TEXT DEFAULT 'PENDING',
      reviewed_by TEXT,
      reviewed_at INTEGER,
      moderator_notes TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (page_id) REFERENCES guide_pages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wiki_evidence_log (
      id TEXT PRIMARY KEY,
      proposal_id TEXT,
      observation_id TEXT,
      user_id TEXT NOT NULL,
      user_reliability REAL DEFAULT 1.0,
      evidence_type TEXT NOT NULL,
      evidence_data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (proposal_id) REFERENCES wiki_knowledge_proposals(id) ON DELETE CASCADE
    );
  `;
  const statements = schemaSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
  for (const stmt of statements) {
    try { db.exec(stmt); } catch {}
  }


  const tableInfos = {
    guide_pages: db.prepare('PRAGMA table_info(guide_pages)').all().map(c => c.name),
    guide_changes: db.prepare('PRAGMA table_info(guide_changes)').all().map(c => c.name),
    guide_versions: db.prepare('PRAGMA table_info(guide_versions)').all().map(c => c.name)
  };
  const guideMigrations = [
    { table: 'guide_pages', col: 'locked', sql: 'ALTER TABLE guide_pages ADD COLUMN locked INTEGER DEFAULT 0' },
    { table: 'guide_pages', col: 'needs_update', sql: 'ALTER TABLE guide_pages ADD COLUMN needs_update INTEGER DEFAULT 0' },
    { table: 'guide_pages', col: 'last_verified_at', sql: 'ALTER TABLE guide_pages ADD COLUMN last_verified_at INTEGER' },
    { table: 'guide_pages', col: 'last_verified_by', sql: 'ALTER TABLE guide_pages ADD COLUMN last_verified_by TEXT' },
    { table: 'guide_pages', col: 'patch_version', sql: 'ALTER TABLE guide_pages ADD COLUMN patch_version TEXT DEFAULT \'\'' },
    { table: 'guide_pages', col: 'created_by', sql: 'ALTER TABLE guide_pages ADD COLUMN created_by TEXT' },
    { table: 'guide_pages', col: 'created_by_name', sql: 'ALTER TABLE guide_pages ADD COLUMN created_by_name TEXT' },
    { table: 'guide_pages', col: 'sort_order', sql: 'ALTER TABLE guide_pages ADD COLUMN sort_order INTEGER DEFAULT 0' },
    { table: 'guide_changes', col: 'new_content_blocks', sql: 'ALTER TABLE guide_changes ADD COLUMN new_content_blocks TEXT' },
    { table: 'guide_changes', col: 'reviewed_at', sql: 'ALTER TABLE guide_changes ADD COLUMN reviewed_at INTEGER' },
    { table: 'guide_changes', col: 'moderator_notes', sql: 'ALTER TABLE guide_changes ADD COLUMN moderator_notes TEXT' },
    { table: 'guide_versions', col: 'snapshot_blocks', sql: 'ALTER TABLE guide_versions ADD COLUMN snapshot_blocks TEXT' },
    { table: 'guide_versions', col: 'changed_by_id', sql: 'ALTER TABLE guide_versions ADD COLUMN changed_by_id TEXT DEFAULT \'\'' },
    { table: 'guide_versions', col: 'game_version', sql: 'ALTER TABLE guide_versions ADD COLUMN game_version TEXT DEFAULT \'\'' }
  ];

  for (const m of guideMigrations) {
    if (!tableInfos[m.table].includes(m.col)) {
      try { db.exec(m.sql); } catch (e) {
        if (!e.message.includes('duplicate column') && !e.message.includes('already exists')) {
          console.error('[GuideSchemas] Migration error:', e.message);
        }
      }
    }
  }


  try {
    const contributorInfo = db.prepare('PRAGMA table_info(guide_contributors)').all();
    const hasPageId = contributorInfo.some(c => c.name === 'page_id');
    const pkColumns = contributorInfo.filter(c => c.pk > 0).map(c => c.name);

    if (hasPageId && pkColumns.length === 1 && pkColumns[0] === 'user_id') {
      db.exec('CREATE TABLE IF NOT EXISTS guide_contributors_new (user_id TEXT NOT NULL, page_id TEXT NOT NULL, approved_changes INTEGER DEFAULT 0, rejected_changes INTEGER DEFAULT 0, total_edits INTEGER DEFAULT 0, last_edit_time INTEGER, PRIMARY KEY (user_id, page_id))');
      db.exec('INSERT OR IGNORE INTO guide_contributors_new (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time) SELECT user_id, COALESCE(NULLIF(page_id, \'\'), \'legacy\'), approved_changes, COALESCE(rejected_changes, 0), COALESCE(total_edits, 0), last_edit_time FROM guide_contributors');
      db.exec('DROP TABLE IF EXISTS guide_contributors_old');
      db.exec('ALTER TABLE guide_contributors RENAME TO guide_contributors_old');
      db.exec('ALTER TABLE guide_contributors_new RENAME TO guide_contributors');
      db.exec('DROP TABLE IF EXISTS guide_contributors_old');
    }
  } catch (e) {  }


  const REQUIRED_WIKI_COLUMNS = {
    guide_pages: [
      'id', 'slug', 'title', 'category', 'content', 'content_blocks',
      'page_type', 'tags', 'game_version', 'summary', 'metadata',
      'version', 'sort_order', 'status', 'locked', 'needs_update', 'last_verified_at',
      'last_verified_by', 'patch_version', 'created_by', 'created_by_name',
      'created_at', 'updated_at'
    ],
    guide_changes: [
      'id', 'guide_id', 'user_id', 'username', 'old_content', 'new_content',
      'new_content_blocks', 'new_title', 'new_category', 'new_tags',
      'new_game_version', 'new_summary', 'change_reason', 'status', 'reviewed_by',
      'reviewed_at', 'moderator_notes', 'created_at'
    ],
    guide_versions: [
      'id', 'guide_id', 'version', 'snapshot', 'snapshot_blocks',
      'changed_by', 'changed_by_id', 'approved_by', 'reason',
      'game_version', 'created_at'
    ],
    guide_contributors: [
      'user_id', 'page_id', 'approved_changes', 'rejected_changes',
      'total_edits', 'last_edit_time'
    ],
    wiki_categories: ['id', 'name', 'description', 'icon', 'sort_order', 'created_by', 'created_at'],
    wiki_comments: ['id', 'page_id', 'user_id', 'username', 'content', 'parent_id', 'type', 'created_at'],
    wiki_page_locks: ['page_id', 'locked_by', 'locked_at', 'reason'],
    wiki_user_roles: ['user_id', 'wiki_role', 'granted_by', 'granted_at'],
    wiki_media: ['id', 'filename', 'url', 'mime_type', 'size_bytes', 'uploaded_by', 'alt_text', 'storage', 'data', 'width', 'height', 'duration_ms', 'created_at'],
    wiki_page_relations: ['id', 'from_page_id', 'to_page_id', 'relation_type', 'metadata', 'created_at'],
    wiki_templates: ['id', 'name', 'layout', 'created_by', 'created_at'],
    wiki_page_reactions: ['id', 'page_id', 'user_id', 'reaction', 'created_at']
  };

  const TYPE_MAP = {
    page_id: 'TEXT', total_edits: 'INTEGER DEFAULT 0', new_content_blocks: 'TEXT',
    reviewed_at: 'INTEGER', moderator_notes: 'TEXT', snapshot_blocks: 'TEXT',
    changed_by_id: "TEXT DEFAULT ''", game_version: "TEXT DEFAULT ''",
    content_blocks: 'TEXT', page_type: "TEXT DEFAULT 'standard'", tags: "TEXT DEFAULT ''",
    summary: "TEXT DEFAULT ''", metadata: 'TEXT', status: "TEXT DEFAULT 'published'",
    locked: 'INTEGER DEFAULT 0', needs_update: 'INTEGER DEFAULT 0',
    last_verified_at: 'INTEGER', last_verified_by: 'TEXT',
    patch_version: "TEXT DEFAULT ''", created_by: 'TEXT', created_by_name: 'TEXT',
    description: "TEXT DEFAULT ''", icon: "TEXT DEFAULT ''",
    sort_order: 'INTEGER DEFAULT 0', parent_id: 'TEXT',
    type: "TEXT DEFAULT 'comment'", new_title: 'TEXT', new_category: 'TEXT',
    new_tags: 'TEXT', new_game_version: 'TEXT', new_summary: 'TEXT',
    mime_type: "TEXT DEFAULT 'image/png'", size_bytes: 'INTEGER DEFAULT 0',
    uploaded_by: "TEXT DEFAULT 'unknown'", alt_text: "TEXT DEFAULT ''",
    storage: "TEXT DEFAULT 'disk'", data: 'TEXT', width: 'INTEGER', height: 'INTEGER', duration_ms: 'INTEGER',
    from_page_id: 'TEXT', to_page_id: 'TEXT', relation_type: 'TEXT',
    layout: 'TEXT', reaction: 'TEXT'
  };

  for (const [table, columns] of Object.entries(REQUIRED_WIKI_COLUMNS)) {
    try {
      const columnInfo = db.prepare(`PRAGMA table_info(\`${table}\`)`).all();
      const existingColumns = new Set(columnInfo.map(c => c.name));
      const missingColumns = columns.filter(c => !existingColumns.has(c));

      if (missingColumns.length > 0) {
        for (const col of missingColumns) {
          const colType = TYPE_MAP[col] || 'TEXT';
          try {
            db.exec(`ALTER TABLE \`${table}\` ADD COLUMN ${col} ${colType}`);
          } catch (alterErr) {  }
        }
      }
    } catch (checkErr) {  }
  }
}
