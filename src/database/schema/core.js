
  export const CORE_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS chat_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      model_used TEXT,
      category TEXT
    );

    CREATE TABLE IF NOT EXISTS user_memories (
      user_id TEXT PRIMARY KEY,
      facts TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_memories (
      guild_id TEXT PRIMARY KEY,
      facts TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      profile_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_config (
      guild_id TEXT PRIMARY KEY,
      config_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS welcome_dm_sent (
      user_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS key_prompt_sent (
      user_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_key_prompt_sent (
      guild_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_approval (
      guild_id TEXT PRIMARY KEY,
      guild_name TEXT NOT NULL,
      status TEXT NOT NULL,
      approved_by TEXT,
      modules TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_history_channel_time ON chat_history (channel_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_profiles_game_username ON profiles (json_extract(profile_data, '$.game_username'));
    CREATE INDEX IF NOT EXISTS idx_profiles_sect ON profiles (json_extract(profile_data, '$.sect'));
    CREATE INDEX IF NOT EXISTS idx_profiles_vacation ON profiles (json_extract(profile_data, '$.vacation.on_vacation'));

    -- idx_profiles_username_nocase backs GET /api/player-search, which sorts
    -- and filters profiles on username. Without it that endpoint was a full
    -- table scan that also had to materialize the wide profile_data blob into
    -- its sorter on every keystroke — the dashboard's largest memory risk.
    --
    -- It is declared NOCASE because the search is case-insensitive, and the
    -- query's ORDER BY must carry the SAME collation or SQLite ignores the
    -- index and falls back to a temp b-tree sort. Pinned by
    -- src/dashboard/playerSearch.query.test.js.
    CREATE INDEX IF NOT EXISTS idx_profiles_username_nocase ON profiles (username COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS contributed_keys (
      key_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      owner_username TEXT NOT NULL,
      api_key TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      requests_helped INTEGER DEFAULT 0,
      added_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_stats (
      stat_key TEXT PRIMARY KEY,
      stat_value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_performance (
      model_name TEXT,
      category TEXT,
      score REAL DEFAULT 1.0,
      requests_served INTEGER DEFAULT 0,
      PRIMARY KEY (model_name, category)
    );

    CREATE TABLE IF NOT EXISTS channel_summaries (
      channel_id TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS image_descriptions (
      image_key TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_conversations (
      channel_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS command_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      guild_id TEXT,
      execution_time INTEGER NOT NULL,
      success INTEGER NOT NULL,
      error_message TEXT,
      timestamp INTEGER NOT NULL
    );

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
      is_pinned INTEGER DEFAULT 0,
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
      base_version INTEGER,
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
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      alt_text TEXT DEFAULT '',
      storage TEXT DEFAULT 'disk',
      data TEXT,
      width INTEGER,
      height INTEGER,
      duration_ms INTEGER,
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

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      timestamp INTEGER NOT NULL,
      template_id TEXT,
      leader_id TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      created_at INTEGER NOT NULL,
      banner_url TEXT,
      start_time INTEGER,
      end_time INTEGER,
      reg_open_time INTEGER,
      reg_close_time INTEGER,
      max_participants INTEGER DEFAULT 0,
      allow_waitlist INTEGER DEFAULT 1,
      require_approval INTEGER DEFAULT 0,
      auto_role_id TEXT,
      auto_channel_type TEXT DEFAULT 'none',
      custom_messages_json TEXT,
      embed_color TEXT DEFAULT '#5865F2',
      recurrence_type TEXT DEFAULT 'none',
      recurrence_days TEXT DEFAULT '[]',
      recurrence_weeks INTEGER DEFAULT 0,
      ping_everyone INTEGER DEFAULT 0,
      channel_config TEXT,
      dm_15min_sent INTEGER DEFAULT 0,
      announcement_9hr_sent INTEGER DEFAULT 0,
      event_started_sent INTEGER DEFAULT 0,
      temp_text_channel_id TEXT,
      temp_voice_channel_id TEXT,
      event_type TEXT DEFAULT 'standard',
      reward TEXT,
      winner_count INTEGER DEFAULT 1,
      tournament_format TEXT DEFAULT '1v1',
      team_mode TEXT DEFAULT 'random',
      winners_json TEXT DEFAULT '[]',
      podium_json TEXT DEFAULT '{}',
      series_id TEXT,
      max_lives INTEGER DEFAULT 1,
      placement_mode TEXT DEFAULT 'podium_only',
      updated_at INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS tournament_judges (
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      assigned_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS tournament_matches (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      match_number INTEGER NOT NULL,
      round INTEGER DEFAULT 1,
      player_ids_json TEXT NOT NULL,
      winner_id TEXT,
      status TEXT DEFAULT 'pending',
      declared_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournament_round_claims (
      event_id TEXT NOT NULL,
      round INTEGER NOT NULL,
      claimed_by TEXT,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, round)
    );

    CREATE TABLE IF NOT EXISTS event_participants (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      status TEXT NOT NULL,
      role_selected TEXT,
      timestamp INTEGER NOT NULL,
      approval_status TEXT DEFAULT 'approved',
      check_in_time INTEGER,
      team_id TEXT,
      is_healer INTEGER DEFAULT 0,
      role_confirmed INTEGER DEFAULT 0,
      checked_in INTEGER DEFAULT 1,
      note TEXT DEFAULT '',
      FOREIGN KEY (event_id) REFERENCES events(id)
    );

    CREATE TABLE IF NOT EXISTS event_templates (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      roles_json TEXT NOT NULL,
      layout_config TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_settings (
      guild_id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_activity_reports (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      week_key TEXT NOT NULL,
      submitted_by TEXT,
      source TEXT NOT NULL,
      processing_location TEXT NOT NULL,
      trust_level TEXT NOT NULL,
      extractor_engine TEXT,
      extractor_version TEXT,
      template_profile TEXT,
      image_sha256 TEXT NOT NULL,
      image_storage_ref TEXT,
      raw_extraction_json TEXT,
      overall_confidence INTEGER,
      verification_json TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      supersedes_report_id TEXT,
      superseded_by_report_id TEXT,
      withdrawn_by TEXT,
      withdrawn_at INTEGER,
      withdraw_reason TEXT,
      created_at INTEGER NOT NULL,
      accepted_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_ga_reports_guild_week ON guild_activity_reports (guild_id, week_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ga_reports_hash ON guild_activity_reports (guild_id, image_sha256);
    CREATE INDEX IF NOT EXISTS idx_ga_reports_submitter ON guild_activity_reports (guild_id, submitted_by, week_key);
    CREATE INDEX IF NOT EXISTS idx_ga_reports_status_created ON guild_activity_reports (status, created_at);

    CREATE TABLE IF NOT EXISTS guild_activity_report_rows (
      id TEXT PRIMARY KEY,
      report_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      week_key TEXT NOT NULL,
      row_index INTEGER NOT NULL,
      name_raw TEXT,
      matched_user_id TEXT,
      matched_uid TEXT,
      name_match_confidence INTEGER,
      position TEXT,
      level INTEGER,
      online_status TEXT,
      online_raw TEXT,
      activity_kind TEXT,
      activity_value INTEGER,
      last_week_activity INTEGER,
      weekly_activity_table INTEGER,
      hero_realm_clears INTEGER,
      is_selected INTEGER DEFAULT 0,
      card_json TEXT,
      confidence_json TEXT,
      flags_json TEXT DEFAULT '[]',
      debug_tokens_json TEXT,
      UNIQUE(report_id, row_index),
      FOREIGN KEY (report_id) REFERENCES guild_activity_reports(id)
    );

    CREATE INDEX IF NOT EXISTS idx_ga_rows_guild_week_user ON guild_activity_report_rows (guild_id, week_key, matched_user_id);

    CREATE TABLE IF NOT EXISTS guild_activity_weekly (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      week_key TEXT NOT NULL,
      user_id TEXT,
      ign_registered TEXT,
      position TEXT,
      level INTEGER,
      online_status TEXT,
      last_week_activity INTEGER,
      weekly_activity_table INTEGER,
      hero_realm_clears INTEGER,
      activity_rank INTEGER,
      card_json TEXT,
      consensus_status TEXT NOT NULL DEFAULT 'draft',
      snapshot_version INTEGER DEFAULT 0,
      distinct_submitters INTEGER DEFAULT 0,
      agreeing_reports INTEGER DEFAULT 0,
      source_report_ids_json TEXT DEFAULT '[]',
      verification_status TEXT,
      consensus_flags_json TEXT DEFAULT '[]',
      locked_at INTEGER,
      updated_at INTEGER NOT NULL,
      UNIQUE(guild_id, week_key, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_ga_weekly_guild_week_status ON guild_activity_weekly (guild_id, week_key, consensus_status, snapshot_version);

    CREATE TABLE IF NOT EXISTS user_guild_preferences (
      user_id TEXT PRIMARY KEY,
      main_guild_id TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_memberships (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      ign_snapshot TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_at INTEGER NOT NULL,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      review_reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(guild_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_guild_memberships_guild_status ON guild_memberships (guild_id, status, requested_at);

    CREATE TABLE IF NOT EXISTS reward_schedules (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER DEFAULT 1,
      recurrence_type TEXT NOT NULL DEFAULT 'none',
      recurrence_interval INTEGER DEFAULT 1,
      recurrence_weekdays_json TEXT DEFAULT '[]',
      monthly_day_of_month INTEGER,
      monthly_ordinal INTEGER,
      monthly_weekday INTEGER,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      start_at INTEGER NOT NULL,
      run_time TEXT,
      end_at INTEGER,
      max_occurrences INTEGER,
      occurrence_count INTEGER DEFAULT 0,
      last_generated_at INTEGER,
      next_run_at INTEGER,
      open_delay_hours REAL DEFAULT 0,
      duration_hours REAL,
      dataset_week_offset_weeks INTEGER DEFAULT -1,
      submission_deadline_weekday INTEGER DEFAULT 1,
      submission_deadline_time TEXT DEFAULT '15:00',
      submission_deadline_timezone TEXT DEFAULT 'UTC',
      auto_open INTEGER DEFAULT 0,
      snapshot_wait_mode TEXT DEFAULT 'wait',
      allow_multiple_rewards INTEGER DEFAULT 0,
      allow_waitlist INTEGER DEFAULT 1,
      reserve_expiry_hours REAL DEFAULT 24,
      promoted_confirm_hours REAL DEFAULT 2,
      confirm_received_required INTEGER DEFAULT 1,
      title_template TEXT,
      description_template TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reward_schedules_guild ON reward_schedules (guild_id, enabled, next_run_at);

    CREATE TABLE IF NOT EXISTS reward_schedule_items (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      quantity INTEGER NOT NULL,
      criteria_json TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (schedule_id) REFERENCES reward_schedules(id)
    );

    CREATE TABLE IF NOT EXISTS reward_campaigns (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      week_key TEXT NOT NULL,
      snapshot_version INTEGER,
      schedule_id TEXT,
      occurrence_key TEXT,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      allow_multiple_rewards INTEGER DEFAULT 0,
      allow_waitlist INTEGER DEFAULT 1,
      reserve_expiry_hours REAL DEFAULT 24,
      promoted_confirm_hours REAL DEFAULT 2,
      confirm_received_required INTEGER DEFAULT 1,
      opens_at INTEGER,
      closes_at INTEGER,
      channel_id TEXT,
      message_id TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(guild_id, occurrence_key)
    );

    CREATE INDEX IF NOT EXISTS idx_reward_campaigns_guild_week ON reward_campaigns (guild_id, week_key, status);
    CREATE INDEX IF NOT EXISTS idx_reward_campaigns_status_closes ON reward_campaigns (status, closes_at);

    CREATE TABLE IF NOT EXISTS reward_items (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      quantity INTEGER NOT NULL,
      criteria_json TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES reward_campaigns(id)
    );

    CREATE INDEX IF NOT EXISTS idx_reward_items_campaign ON reward_items (campaign_id, status, sort_order);

    CREATE TABLE IF NOT EXISTS reward_claims (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      reward_item_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      ign_registered TEXT,
      eligibility_snapshot_json TEXT,
      status TEXT NOT NULL,
      queue_kind TEXT NOT NULL,
      slot_number INTEGER,
      source TEXT NOT NULL DEFAULT 'self',
      claimed_at INTEGER NOT NULL,
      reserved_expires_at INTEGER,
      promoted_at INTEGER,
      distributed_by TEXT,
      distributed_at INTEGER,
      received_confirmed_at INTEGER,
      released_by TEXT,
      released_at INTEGER,
      release_reason TEXT,
      disqualified_by TEXT,
      disqualified_at INTEGER,
      disqualify_reason TEXT,
      UNIQUE(reward_item_id, user_id),
      FOREIGN KEY (campaign_id) REFERENCES reward_campaigns(id),
      FOREIGN KEY (reward_item_id) REFERENCES reward_items(id)
    );

    CREATE INDEX IF NOT EXISTS idx_reward_claims_campaign_item ON reward_claims (campaign_id, reward_item_id, status, claimed_at);
    CREATE INDEX IF NOT EXISTS idx_reward_claims_user ON reward_claims (guild_id, user_id, status);
    CREATE INDEX IF NOT EXISTS idx_reward_claims_status_expires ON reward_claims (status, reserved_expires_at);
    CREATE INDEX IF NOT EXISTS idx_reward_claims_item_status_claimed ON reward_claims (reward_item_id, status, claimed_at);

    CREATE TABLE IF NOT EXISTS reward_audit_log (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      campaign_id TEXT,
      reward_item_id TEXT,
      claim_id TEXT,
      report_id TEXT,
      actor_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_user_id TEXT,
      before_status TEXT,
      after_status TEXT,
      reason TEXT,
      metadata_json TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reward_audit_guild_time ON reward_audit_log (guild_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS custom_stickers (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      name TEXT NOT NULL,
      image_url TEXT NOT NULL,
      storage TEXT DEFAULT 'disk',
      data TEXT,
      mime_type TEXT DEFAULT 'image/png',
      size_bytes INTEGER DEFAULT 0,
      discord_sticker_id TEXT,
      kind TEXT DEFAULT 'sticker',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_custom_fields (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      options_json TEXT,
      required INTEGER DEFAULT 0,
      validation_rules_json TEXT,
      order_index INTEGER DEFAULT 0,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_form_responses (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      field_id TEXT NOT NULL,
      response_value TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_teams (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      team_name TEXT NOT NULL,
      captain_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_reminders (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      remind_at INTEGER NOT NULL,
      target_role_id TEXT,
      status TEXT DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_events_guild ON events(guild_id);
    CREATE INDEX IF NOT EXISTS idx_event_form_responses_event_user ON event_form_responses(event_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_event_teams_event ON event_teams(event_id);
    CREATE INDEX IF NOT EXISTS idx_contributed_keys_owner_status ON contributed_keys(owner_id, status, provider);

    CREATE TABLE IF NOT EXISTS event_guild_roles (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      emoji TEXT,
      color TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_event_roles (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      guild_role_id TEXT,
      name TEXT NOT NULL,
      emoji TEXT,
      max_slots INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_event_guild_roles_guild ON event_guild_roles(guild_id);
    CREATE INDEX IF NOT EXISTS idx_event_event_roles_event ON event_event_roles(event_id);
    -- Scheduler hot paths. The 60s tick narrows events by status, by series
    -- slot (recurring-spawn dedupe) and by ended-with-temp-channel. Without
    -- these every pass is a full scan of the events table.
    CREATE INDEX IF NOT EXISTS idx_events_status_time ON events(status, start_time);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_events_series_start ON events(series_id, start_time);
    CREATE INDEX IF NOT EXISTS idx_events_end_time ON events(end_time);

    CREATE TABLE IF NOT EXISTS discord_users (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL DEFAULT '',
      ign TEXT DEFAULT '',
      game_uid TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_discord_users_ign ON discord_users(ign);
    CREATE INDEX IF NOT EXISTS idx_discord_users_username ON discord_users(username COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_events_guild_start ON events(guild_id, start_time);
    CREATE INDEX IF NOT EXISTS idx_event_participants_event ON event_participants(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_participants_event_status ON event_participants(event_id, status);
    CREATE INDEX IF NOT EXISTS idx_tournament_matches_event ON tournament_matches(event_id, match_number);
    CREATE INDEX IF NOT EXISTS idx_event_custom_fields_event ON event_custom_fields(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_form_responses_event ON event_form_responses(event_id);
    CREATE INDEX IF NOT EXISTS idx_guide_changes_guide_status ON guide_changes(guide_id, status);
    CREATE INDEX IF NOT EXISTS idx_guide_changes_created ON guide_changes(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_guide_versions_guide ON guide_versions(guide_id, version);
    CREATE INDEX IF NOT EXISTS idx_wiki_comments_page ON wiki_comments(page_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_wiki_media_created ON wiki_media(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_custom_stickers_guild ON custom_stickers(guild_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_command_history_user_time ON command_history(user_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_command_history_guild_time ON command_history(guild_id, timestamp DESC);
  `;

export const CORE_AUDIT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS event_role_audit_logs (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    original_role TEXT NOT NULL,
    final_role TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    changed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_role_audit_event ON event_role_audit_logs(event_id);
  CREATE TABLE IF NOT EXISTS event_audit_logs (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_event_audit_event ON event_audit_logs(event_id);
`;

export const CORE_COLUMN_MIGRATIONS = [
    { table: "contributed_keys", col: "tokens_contributed", sql: "ALTER TABLE contributed_keys ADD COLUMN tokens_contributed INTEGER DEFAULT 0" },
    { table: "chat_history", col: "model_used", sql: "ALTER TABLE chat_history ADD COLUMN model_used TEXT" },
    { table: "chat_history", col: "category", sql: "ALTER TABLE chat_history ADD COLUMN category TEXT" },
    { table: "guide_pages", col: "sort_order", sql: "ALTER TABLE guide_pages ADD COLUMN sort_order INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "metadata", sql: "ALTER TABLE guide_pages ADD COLUMN metadata TEXT" },
    { table: "guide_pages", col: "content_blocks", sql: "ALTER TABLE guide_pages ADD COLUMN content_blocks TEXT" },
    { table: "guide_pages", col: "page_type", sql: "ALTER TABLE guide_pages ADD COLUMN page_type TEXT DEFAULT 'standard'" },
    { table: "guide_pages", col: "tags", sql: "ALTER TABLE guide_pages ADD COLUMN tags TEXT DEFAULT ''" },
    { table: "guide_pages", col: "game_version", sql: "ALTER TABLE guide_pages ADD COLUMN game_version TEXT DEFAULT ''" },
    { table: "guide_pages", col: "summary", sql: "ALTER TABLE guide_pages ADD COLUMN summary TEXT DEFAULT ''" },
    { table: "guide_pages", col: "status", sql: "ALTER TABLE guide_pages ADD COLUMN status TEXT DEFAULT 'published'" },
    { table: "guide_pages", col: "locked", sql: "ALTER TABLE guide_pages ADD COLUMN locked INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "needs_update", sql: "ALTER TABLE guide_pages ADD COLUMN needs_update INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "last_verified_at", sql: "ALTER TABLE guide_pages ADD COLUMN last_verified_at INTEGER" },
    { table: "guide_pages", col: "last_verified_by", sql: "ALTER TABLE guide_pages ADD COLUMN last_verified_by TEXT" },
    { table: "guide_pages", col: "patch_version", sql: "ALTER TABLE guide_pages ADD COLUMN patch_version TEXT DEFAULT ''" },
    { table: "guide_pages", col: "created_by", sql: "ALTER TABLE guide_pages ADD COLUMN created_by TEXT" },
    { table: "guide_pages", col: "created_by_name", sql: "ALTER TABLE guide_pages ADD COLUMN created_by_name TEXT" },
    { table: "guide_changes", col: "new_content_blocks", sql: "ALTER TABLE guide_changes ADD COLUMN new_content_blocks TEXT" },
    { table: "guide_changes", col: "reviewed_at", sql: "ALTER TABLE guide_changes ADD COLUMN reviewed_at INTEGER" },
    { table: "guide_changes", col: "moderator_notes", sql: "ALTER TABLE guide_changes ADD COLUMN moderator_notes TEXT" },
    { table: "guide_changes", col: "base_version", sql: "ALTER TABLE guide_changes ADD COLUMN base_version INTEGER" },
    { table: "guide_versions", col: "snapshot_blocks", sql: "ALTER TABLE guide_versions ADD COLUMN snapshot_blocks TEXT" },
    { table: "guide_versions", col: "changed_by_id", sql: "ALTER TABLE guide_versions ADD COLUMN changed_by_id TEXT DEFAULT ''" },
    { table: "guide_versions", col: "game_version", sql: "ALTER TABLE guide_versions ADD COLUMN game_version TEXT DEFAULT ''" },
    { table: "events", col: "banner_url", sql: "ALTER TABLE events ADD COLUMN banner_url TEXT" },
    { table: "events", col: "start_time", sql: "ALTER TABLE events ADD COLUMN start_time INTEGER" },
    { table: "events", col: "end_time", sql: "ALTER TABLE events ADD COLUMN end_time INTEGER" },
    { table: "events", col: "reg_open_time", sql: "ALTER TABLE events ADD COLUMN reg_open_time INTEGER" },
    { table: "events", col: "reg_close_time", sql: "ALTER TABLE events ADD COLUMN reg_close_time INTEGER" },
    { table: "events", col: "max_participants", sql: "ALTER TABLE events ADD COLUMN max_participants INTEGER DEFAULT 0" },
    { table: "events", col: "allow_waitlist", sql: "ALTER TABLE events ADD COLUMN allow_waitlist INTEGER DEFAULT 1" },
    { table: "events", col: "require_approval", sql: "ALTER TABLE events ADD COLUMN require_approval INTEGER DEFAULT 0" },
    { table: "events", col: "auto_role_id", sql: "ALTER TABLE events ADD COLUMN auto_role_id TEXT" },
    { table: "events", col: "auto_channel_type", sql: "ALTER TABLE events ADD COLUMN auto_channel_type TEXT DEFAULT 'none'" },
    { table: "events", col: "custom_messages_json", sql: "ALTER TABLE events ADD COLUMN custom_messages_json TEXT" },
    { table: "events", col: "embed_color", sql: "ALTER TABLE events ADD COLUMN embed_color TEXT DEFAULT '#5865F2'" },
    { table: "events", col: "recurrence_type", sql: "ALTER TABLE events ADD COLUMN recurrence_type TEXT DEFAULT 'none'" },
    { table: "events", col: "recurrence_days", sql: "ALTER TABLE events ADD COLUMN recurrence_days TEXT DEFAULT '[]'" },
    { table: "events", col: "recurrence_weeks", sql: "ALTER TABLE events ADD COLUMN recurrence_weeks INTEGER DEFAULT 0" },
    { table: "events", col: "ping_everyone", sql: "ALTER TABLE events ADD COLUMN ping_everyone INTEGER DEFAULT 0" },
    { table: "events", col: "channel_config", sql: "ALTER TABLE events ADD COLUMN channel_config TEXT" },
    { table: "events", col: "dm_15min_sent", sql: "ALTER TABLE events ADD COLUMN dm_15min_sent INTEGER DEFAULT 0" },
    { table: "events", col: "announcement_9hr_sent", sql: "ALTER TABLE events ADD COLUMN announcement_9hr_sent INTEGER DEFAULT 0" },
    { table: "events", col: "event_started_sent", sql: "ALTER TABLE events ADD COLUMN event_started_sent INTEGER DEFAULT 0" },
    { table: "events", col: "temp_text_channel_id", sql: "ALTER TABLE events ADD COLUMN temp_text_channel_id TEXT" },
    { table: "events", col: "temp_voice_channel_id", sql: "ALTER TABLE events ADD COLUMN temp_voice_channel_id TEXT" },
    { table: "events", col: "event_type", sql: "ALTER TABLE events ADD COLUMN event_type TEXT DEFAULT 'standard'" },
    { table: "events", col: "reward", sql: "ALTER TABLE events ADD COLUMN reward TEXT" },
    { table: "events", col: "winner_count", sql: "ALTER TABLE events ADD COLUMN winner_count INTEGER DEFAULT 1" },
    { table: "events", col: "tournament_format", sql: "ALTER TABLE events ADD COLUMN tournament_format TEXT DEFAULT '1v1'" },
    { table: "events", col: "team_mode", sql: "ALTER TABLE events ADD COLUMN team_mode TEXT DEFAULT 'random'" },
    { table: "events", col: "winners_json", sql: "ALTER TABLE events ADD COLUMN winners_json TEXT DEFAULT '[]'" },
    { table: "events", col: "podium_json", sql: "ALTER TABLE events ADD COLUMN podium_json TEXT DEFAULT '{}'" },
    { table: "events", col: "series_id", sql: "ALTER TABLE events ADD COLUMN series_id TEXT" },
    { table: "events", col: "max_lives", sql: "ALTER TABLE events ADD COLUMN max_lives INTEGER DEFAULT 1" },
    { table: "events", col: "placement_mode", sql: "ALTER TABLE events ADD COLUMN placement_mode TEXT DEFAULT 'podium_only'" },
    { table: "tournament_matches", col: "updated_at", sql: "ALTER TABLE tournament_matches ADD COLUMN updated_at INTEGER DEFAULT 0" },
    { table: "tournament_matches", col: "cooldown_until", sql: "ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0" },
    { table: "tournament_matches", col: "is_placement_match", sql: "ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0" },
    { table: "event_participants", col: "approval_status", sql: "ALTER TABLE event_participants ADD COLUMN approval_status TEXT DEFAULT 'approved'" },
    { table: "event_participants", col: "check_in_time", sql: "ALTER TABLE event_participants ADD COLUMN check_in_time INTEGER" },
    { table: "event_participants", col: "team_id", sql: "ALTER TABLE event_participants ADD COLUMN team_id TEXT" },
    { table: "event_participants", col: "is_healer", sql: "ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0" },
    { table: "event_participants", col: "role_confirmed", sql: "ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0" },
    { table: "event_participants", col: "checked_in", sql: "ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1" },
    { table: "event_participants", col: "final_placement", sql: "ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0" },
    { table: "event_participants", col: "note", sql: "ALTER TABLE event_participants ADD COLUMN note TEXT DEFAULT ''" },
    { table: "discord_users", col: "ign", sql: "ALTER TABLE discord_users ADD COLUMN ign TEXT DEFAULT ''" },
    { table: "discord_users", col: "game_uid", sql: "ALTER TABLE discord_users ADD COLUMN game_uid TEXT DEFAULT ''" },
    { table: "discord_users", col: "avatar_url", sql: "ALTER TABLE discord_users ADD COLUMN avatar_url TEXT DEFAULT ''" },
    { table: "guild_approval", col: "guild_icon", sql: "ALTER TABLE guild_approval ADD COLUMN guild_icon TEXT DEFAULT ''" },
    { table: "custom_stickers", col: "storage", sql: "ALTER TABLE custom_stickers ADD COLUMN storage TEXT DEFAULT 'disk'" },
    { table: "custom_stickers", col: "data", sql: "ALTER TABLE custom_stickers ADD COLUMN data TEXT" },
    { table: "custom_stickers", col: "mime_type", sql: "ALTER TABLE custom_stickers ADD COLUMN mime_type TEXT DEFAULT 'image/png'" },
    { table: "custom_stickers", col: "size_bytes", sql: "ALTER TABLE custom_stickers ADD COLUMN size_bytes INTEGER DEFAULT 0" },
    { table: "custom_stickers", col: "discord_sticker_id", sql: "ALTER TABLE custom_stickers ADD COLUMN discord_sticker_id TEXT" },
    { table: "custom_stickers", col: "kind", sql: "ALTER TABLE custom_stickers ADD COLUMN kind TEXT DEFAULT 'sticker'" },
];
