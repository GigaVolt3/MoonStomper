
export const MEDIA_CHUNKS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS media_chunks (
    media_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    chunk_data TEXT NOT NULL,
    PRIMARY KEY (media_id, chunk_index)
  );
`;

export const PERSONALITY_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS user_personality (
    user_id TEXT PRIMARY KEY,
    personality_data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

export const NOTIFICATION_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS user_notification_settings (
    user_id TEXT PRIMARY KEY,
    settings_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    data_json TEXT NOT NULL,
    is_read INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    guild_id TEXT,
    channel_id TEXT,
    message_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_notifications_uid ON user_notifications (user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS beta_channel_reads (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    last_read_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, guild_id, channel_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_beta_channel_reads_user ON beta_channel_reads (user_id, guild_id, channel_id)`,
  `CREATE TABLE IF NOT EXISTS user_channel_mutes (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    muted_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, guild_id, channel_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_channel_levels (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    level TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, guild_id, channel_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_channel_levels_scope ON user_channel_levels (guild_id, channel_id)`,
  `CREATE TABLE IF NOT EXISTS user_push_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    token TEXT NOT NULL,
    device_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_push_tokens_uid ON user_push_tokens (user_id)`,
  `CREATE TABLE IF NOT EXISTS user_server_notification_settings (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, guild_id)
  )`,
  `CREATE TABLE IF NOT EXISTS guild_notification_policy (
    guild_id TEXT PRIMARY KEY,
    policy_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS guild_joining_policy (
    guild_id TEXT PRIMARY KEY,
    policy TEXT NOT NULL DEFAULT 'request_to_join',
    rules_text TEXT DEFAULT '',
    auto_invite_channel_id TEXT DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS server_join_requests (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT DEFAULT '',
    decision_by TEXT,
    decision_reason TEXT,
    invite_url TEXT,
    invite_expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_join_requests_guild ON server_join_requests (guild_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_join_requests_user ON server_join_requests (user_id, status)`,
  // Discord OAuth tokens (guilds.join) so the bot can add an approved member
  // directly. Encrypted at rest and exported to the private backup repository
  // on purpose so tokens survive ephemeral disk resets.
  `CREATE TABLE IF NOT EXISTS user_discord_tokens (
    user_id TEXT PRIMARY KEY,
    access_token_enc TEXT NOT NULL,
    refresh_token_enc TEXT DEFAULT '',
    expires_at INTEGER DEFAULT 0,
    scopes TEXT DEFAULT '',
    updated_at INTEGER NOT NULL
  )`
];

// M3/A11: partner and disciple invitations move from DM-only buttons into a
// persistent, idempotent inbox. Guild join approvals stay in
// server_join_requests and are surfaced by the same invitations screen.
export const INVITATIONS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS user_invitations (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    inviter_id TEXT NOT NULL,
    invitee_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    message TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    decided_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_invitations_invitee ON user_invitations (invitee_id, status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_user_invitations_inviter ON user_invitations (inviter_id, status, created_at DESC)`,
  // One pending invite per direction/type; the service treats a conflict as
  // "already pending" instead of creating duplicates.
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_user_invitations_pending ON user_invitations (type, inviter_id, invitee_id) WHERE status = 'pending'`
];

export const NOTIFICATION_COLUMN_MIGRATIONS = [
  { table: 'user_notifications', col: 'guild_id', sql: 'ALTER TABLE user_notifications ADD COLUMN guild_id TEXT' },
  { table: 'user_notifications', col: 'channel_id', sql: 'ALTER TABLE user_notifications ADD COLUMN channel_id TEXT' },
  { table: 'user_notifications', col: 'message_id', sql: 'ALTER TABLE user_notifications ADD COLUMN message_id TEXT' }
];

export const GROQ_CATALOG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS groq_model_catalog (
    model_id TEXT PRIMARY KEY,
    display_name TEXT,
    owned_by TEXT,
    source TEXT,
    active INTEGER DEFAULT 1,
    chat_capable INTEGER DEFAULT 1,
    context_window INTEGER,
    max_completion_tokens INTEGER,
    tpm INTEGER,
    rpm INTEGER,
    rpd INTEGER,
    speed_tps REAL,
    price_input_per_m REAL,
    price_output_per_m REAL,
    max_file_size TEXT,
    priority REAL DEFAULT 0,
    tier TEXT,
    reason TEXT,
    evaluation_json TEXT,
    first_seen_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    evaluated_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS groq_model_catalog_meta (
    meta_key TEXT PRIMARY KEY,
    meta_value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

export const PRESENCE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS user_presence (
    user_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

export const APP_LINK_CODES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS app_link_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    avatar TEXT,
    role TEXT NOT NULL,
    managed TEXT NOT NULL DEFAULT '[]',
    shared TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    device_id TEXT,
    host TEXT
  );
`;

export const APP_LINK_CODE_COLUMN_MIGRATIONS = [
  { table: 'app_link_codes', col: 'device_id', sql: 'ALTER TABLE app_link_codes ADD COLUMN device_id TEXT' },
  { table: 'app_link_codes', col: 'host', sql: 'ALTER TABLE app_link_codes ADD COLUMN host TEXT' }
];

export const MEDIA_ASSETS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'github_release',
    github_owner TEXT NOT NULL,
    github_repo TEXT NOT NULL,
    release_id INTEGER NOT NULL,
    release_tag TEXT NOT NULL,
    asset_id INTEGER NOT NULL,
    asset_filename TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    logical_folder TEXT NOT NULL DEFAULT 'Other',
    file_size INTEGER NOT NULL,
    mime_type TEXT NOT NULL,
    sha256 TEXT,
    uploaded_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public',
    ref_count INTEGER NOT NULL DEFAULT 1,
    associated_resource_type TEXT,
    associated_resource_id TEXT,
    status TEXT NOT NULL DEFAULT 'active'
  )`,
  'CREATE INDEX IF NOT EXISTS idx_media_folder ON media_assets(logical_folder)',
  'CREATE INDEX IF NOT EXISTS idx_media_uploader ON media_assets(uploaded_by)',
  'CREATE INDEX IF NOT EXISTS idx_media_status ON media_assets(status)',
  'CREATE INDEX IF NOT EXISTS idx_media_asset_id ON media_assets(asset_id)'
];

export const GUIDE_WIKI_SCHEMA_SQL = `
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

export const GUIDE_WIKI_COLUMN_MIGRATIONS = [
  { table: 'guide_pages', col: 'is_pinned', sql: 'ALTER TABLE guide_pages ADD COLUMN is_pinned INTEGER DEFAULT 0' },
  { table: 'guide_pages', col: 'sort_order', sql: 'ALTER TABLE guide_pages ADD COLUMN sort_order INTEGER DEFAULT 0' },
  { table: 'guide_pages', col: 'metadata', sql: 'ALTER TABLE guide_pages ADD COLUMN metadata TEXT' },
  { table: 'guide_pages', col: 'content_blocks', sql: 'ALTER TABLE guide_pages ADD COLUMN content_blocks TEXT' },
  { table: 'guide_pages', col: 'page_type', sql: "ALTER TABLE guide_pages ADD COLUMN page_type TEXT DEFAULT 'standard'" },
  { table: 'guide_pages', col: 'tags', sql: "ALTER TABLE guide_pages ADD COLUMN tags TEXT DEFAULT ''" },
  { table: 'guide_pages', col: 'game_version', sql: "ALTER TABLE guide_pages ADD COLUMN game_version TEXT DEFAULT ''" },
  { table: 'guide_pages', col: 'summary', sql: "ALTER TABLE guide_pages ADD COLUMN summary TEXT DEFAULT ''" },
  { table: 'guide_pages', col: 'status', sql: "ALTER TABLE guide_pages ADD COLUMN status TEXT DEFAULT 'published'" },
  { table: 'guide_pages', col: 'locked', sql: 'ALTER TABLE guide_pages ADD COLUMN locked INTEGER DEFAULT 0' },
  { table: 'guide_pages', col: 'needs_update', sql: 'ALTER TABLE guide_pages ADD COLUMN needs_update INTEGER DEFAULT 0' },
  { table: 'guide_pages', col: 'last_verified_at', sql: 'ALTER TABLE guide_pages ADD COLUMN last_verified_at INTEGER' },
  { table: 'guide_pages', col: 'last_verified_by', sql: 'ALTER TABLE guide_pages ADD COLUMN last_verified_by TEXT' },
  { table: 'guide_pages', col: 'patch_version', sql: "ALTER TABLE guide_pages ADD COLUMN patch_version TEXT DEFAULT ''" },
  { table: 'guide_pages', col: 'created_by', sql: 'ALTER TABLE guide_pages ADD COLUMN created_by TEXT' },
  { table: 'guide_pages', col: 'created_by_name', sql: 'ALTER TABLE guide_pages ADD COLUMN created_by_name TEXT' },
  { table: 'guide_changes', col: 'new_content_blocks', sql: 'ALTER TABLE guide_changes ADD COLUMN new_content_blocks TEXT' },
  { table: 'guide_changes', col: 'reviewed_at', sql: 'ALTER TABLE guide_changes ADD COLUMN reviewed_at INTEGER' },
  { table: 'guide_changes', col: 'moderator_notes', sql: 'ALTER TABLE guide_changes ADD COLUMN moderator_notes TEXT' },
  { table: 'guide_changes', col: 'base_version', sql: 'ALTER TABLE guide_changes ADD COLUMN base_version INTEGER' },
  { table: 'guide_versions', col: 'snapshot_blocks', sql: 'ALTER TABLE guide_versions ADD COLUMN snapshot_blocks TEXT' },
  { table: 'guide_versions', col: 'changed_by_id', sql: "ALTER TABLE guide_versions ADD COLUMN changed_by_id TEXT DEFAULT ''" },
  { table: 'guide_versions', col: 'game_version', sql: "ALTER TABLE guide_versions ADD COLUMN game_version TEXT DEFAULT ''" },
  { table: 'wiki_media', col: 'storage', sql: "ALTER TABLE wiki_media ADD COLUMN storage TEXT DEFAULT 'disk'" },
  { table: 'wiki_media', col: 'data', sql: 'ALTER TABLE wiki_media ADD COLUMN data TEXT' },
  { table: 'wiki_media', col: 'width', sql: 'ALTER TABLE wiki_media ADD COLUMN width INTEGER' },
  { table: 'wiki_media', col: 'height', sql: 'ALTER TABLE wiki_media ADD COLUMN height INTEGER' },
  { table: 'wiki_media', col: 'duration_ms', sql: 'ALTER TABLE wiki_media ADD COLUMN duration_ms INTEGER' }
];

export const WIKI_MEDIA_COLUMNS = {
  storage: "TEXT DEFAULT 'disk'",
  data: 'TEXT',
  width: 'INTEGER',
  height: 'INTEGER',
  duration_ms: 'INTEGER'
};

export const CUSTOM_STICKER_COLUMNS = {
  storage: "TEXT DEFAULT 'disk'",
  data: 'TEXT',
  mime_type: "TEXT DEFAULT 'image/png'",
  size_bytes: 'INTEGER DEFAULT 0',
  discord_sticker_id: 'TEXT',
  kind: "TEXT DEFAULT 'sticker'"
};

export const REDEEM_CODES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS redeem_codes (
    code TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('active','expired','removed')),
    added_at TEXT,
    verified_at TEXT,
    expires_at TEXT,
    expired_at TEXT,
    source TEXT NOT NULL DEFAULT 'yar.gg',
    first_seen_at INTEGER NOT NULL,
    last_synced_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_redeem_codes_status ON redeem_codes(status, first_seen_at DESC);

  CREATE TABLE IF NOT EXISTS code_usage (
    account_id TEXT NOT NULL,
    code TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('used','reported_expired')),
    marked_at INTEGER NOT NULL,
    source TEXT NOT NULL,
    PRIMARY KEY (account_id, code)
  );
  CREATE INDEX IF NOT EXISTS idx_code_usage_code ON code_usage(code);

  CREATE TABLE IF NOT EXISTS code_sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    etag TEXT,
    payload_hash TEXT,
    last_ok_at INTEGER,
    last_attempt_at INTEGER,
    stale INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
  );

  CREATE TABLE IF NOT EXISTS guild_code_channels (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    enabled_by TEXT,
    enabled_at INTEGER,
    last_posted_at INTEGER,
    disabled_reason TEXT
  );

  CREATE TABLE IF NOT EXISTS posted_codes (
    guild_id TEXT NOT NULL,
    code TEXT NOT NULL,
    message_id TEXT,
    posted_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, code)
  );
`;

// Reasons a player can give when reporting a code. Unknown reasons degrade to
// 'expired' in the route. Versioned separately because REDEEM_CODES_SCHEMA_SQL
// (migration 7) already shipped: existing databases only get this table
// through migration 8.
export const CODE_REPORTS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS code_reports (
    account_id TEXT NOT NULL,
    code TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('used','notwork','wrong','expired','spam')),
    source TEXT NOT NULL DEFAULT 'web',
    reported_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, code)
  );
  CREATE INDEX IF NOT EXISTS idx_code_reports_code ON code_reports(code);
`;

// Where Winds Meet build DPS: per-user link profile, raw roleInfo snapshots
// (pruned to 90d / newest 50) and deduplicated builds keyed by fingerprint.
// card_json/detail_json are the materialized API payloads; bundle_sha and
// engine_ver let reads lazily recompute when data or engine changes.
export const WWM_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS wwm_link (
    user_id TEXT PRIMARY KEY,
    role_id TEXT,
    role_name TEXT,
    link_json TEXT,
    linked_at INTEGER,
    last_fetch_at INTEGER,
    last_fetch_status TEXT
  );

  CREATE TABLE IF NOT EXISTS wwm_snapshot (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    build_fp TEXT,
    raw_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wwm_snapshot_user_fetched ON wwm_snapshot (user_id, fetched_at);

  CREATE TABLE IF NOT EXISTS wwm_build (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    build_fp TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    times_seen INTEGER NOT NULL DEFAULT 1,
    label TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    matched_build_override TEXT,
    card_json TEXT,
    detail_json TEXT,
    dps REAL,
    bundle_sha TEXT,
    engine_ver TEXT,
    graduation_rate REAL,
    build_name TEXT,
    rotation_name TEXT,
    path TEXT,
    result_json TEXT,
    calculated_at TEXT,
    UNIQUE (user_id, build_fp)
  );
  CREATE INDEX IF NOT EXISTS idx_wwm_build_user ON wwm_build (user_id);

  CREATE TABLE IF NOT EXISTS wwm_catalogue (
    type TEXT NOT NULL,
    name_key TEXT NOT NULL,
    name TEXT NOT NULL,
    official_id TEXT,
    icon_url TEXT,
    source TEXT NOT NULL DEFAULT 'scan',
    aliases_json TEXT,
    first_seen INTEGER,
    last_seen INTEGER,
    seen_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (type, name_key)
  );
  CREATE INDEX IF NOT EXISTS idx_wwm_catalogue_id ON wwm_catalogue (type, official_id);
  CREATE TABLE IF NOT EXISTS wwm_catalogue_reporters (
    type TEXT NOT NULL,
    name_key TEXT NOT NULL,
    official_id TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL,
    reported_at INTEGER NOT NULL,
    PRIMARY KEY (type, name_key, official_id, user_id)
  );
`;

// Store-only DPS (v13): results computed by the public where-builds-meet site
// (driven by the app) and POSTed to us. Existing DBs get these via ALTER in
// migration 13; fresh DBs get them from WWM_SCHEMA_SQL above.
export const WWM_RESULT_COLUMN_MIGRATIONS = [
  { table: 'wwm_build', col: 'graduation_rate', sql: 'ALTER TABLE wwm_build ADD COLUMN graduation_rate REAL' },
  { table: 'wwm_build', col: 'build_name', sql: 'ALTER TABLE wwm_build ADD COLUMN build_name TEXT' },
  { table: 'wwm_build', col: 'rotation_name', sql: 'ALTER TABLE wwm_build ADD COLUMN rotation_name TEXT' },
  { table: 'wwm_build', col: 'path', sql: 'ALTER TABLE wwm_build ADD COLUMN path TEXT' },
  { table: 'wwm_build', col: 'result_json', sql: 'ALTER TABLE wwm_build ADD COLUMN result_json TEXT' },
  { table: 'wwm_build', col: 'calculated_at', sql: 'ALTER TABLE wwm_build ADD COLUMN calculated_at TEXT' }
];
