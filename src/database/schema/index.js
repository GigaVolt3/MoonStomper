
import { CORE_SCHEMA_SQL, CORE_AUDIT_SCHEMA_SQL, CORE_COLUMN_MIGRATIONS } from './core.js';
import {
  MEDIA_CHUNKS_SCHEMA_SQL,
  PERSONALITY_SCHEMA_SQL,
  NOTIFICATION_SCHEMA_STATEMENTS,
  NOTIFICATION_COLUMN_MIGRATIONS,
  INVITATIONS_SCHEMA_STATEMENTS,
  GROQ_CATALOG_SCHEMA_SQL,
  PRESENCE_SCHEMA_SQL,
  APP_LINK_CODES_SCHEMA_SQL,
  APP_LINK_CODE_COLUMN_MIGRATIONS,
  MEDIA_ASSETS_SCHEMA_STATEMENTS,
  GUIDE_WIKI_SCHEMA_SQL,
  GUIDE_WIKI_COLUMN_MIGRATIONS,
  REDEEM_CODES_SCHEMA_SQL,
  CODE_REPORTS_SCHEMA_SQL,
  WWM_SCHEMA_SQL,
  WWM_RESULT_COLUMN_MIGRATIONS
} from './features.js';
import { ensureGuideContributorsPk } from './guideContributors.js';
import { migrateWeeklyRewardTiming, repairRewardCampaignOpensAt } from './weeklyTiming.js';
import { execSchemaSql, ensureSchemaColumn, runSchemaMigrations, splitSchemaParts } from './runner.js';

function ensureColumns(handle, migrations, label) {
  for (const migration of migrations) {
    ensureSchemaColumn(handle, migration, label);
  }
}

export const SCHEMA_MIGRATIONS = [
  {
    version: 1,
    name: 'core',
    up(handle) {
      const parts = splitSchemaParts(CORE_SCHEMA_SQL);
      for (const statement of parts.tables) execSchemaSql(handle, statement, 'core');
      ensureColumns(handle, CORE_COLUMN_MIGRATIONS, 'core');
      for (const statement of parts.indexes) execSchemaSql(handle, statement, 'core-index');
      execSchemaSql(handle, CORE_AUDIT_SCHEMA_SQL, 'core-audit');
    }
  },
  {
    version: 2,
    name: 'guide_wiki',
    up(handle) {
      execSchemaSql(handle, GUIDE_WIKI_SCHEMA_SQL, 'guide-wiki');
      ensureColumns(handle, GUIDE_WIKI_COLUMN_MIGRATIONS, 'guide-wiki');
    }
  },
  {
    version: 3,
    name: 'guide_contributors_pk',
    transactional: false,
    up(handle) {
      ensureGuideContributorsPk(handle);
    }
  },
  {
    version: 4,
    name: 'notifications',
    up(handle) {
      execSchemaSql(handle, NOTIFICATION_SCHEMA_STATEMENTS.join(';\n'), 'notifications');
      ensureColumns(handle, NOTIFICATION_COLUMN_MIGRATIONS, 'notifications');
    }
  },
  {
    version: 5,
    name: 'features',
    up(handle) {
      execSchemaSql(handle, APP_LINK_CODES_SCHEMA_SQL, 'app-link-codes');
      ensureColumns(handle, APP_LINK_CODE_COLUMN_MIGRATIONS, 'app-link-codes');
      execSchemaSql(handle, MEDIA_CHUNKS_SCHEMA_SQL, 'media-chunks');
      execSchemaSql(handle, PERSONALITY_SCHEMA_SQL, 'personality');
      execSchemaSql(handle, GROQ_CATALOG_SCHEMA_SQL, 'groq-catalog');
      execSchemaSql(handle, PRESENCE_SCHEMA_SQL, 'presence');
      execSchemaSql(handle, MEDIA_ASSETS_SCHEMA_STATEMENTS.join(';\n'), 'media-assets');
    }
  },
  {
    // Guild activity + rewards tables live in CORE_SCHEMA_SQL for fresh
    // databases; existing databases already applied v1, so v6 creates the
    // reward tables (idempotent) and backfills campaign announcement cols.
    version: 6,
    name: 'guild_rewards',
    up(handle) {
      const rewardTables = [
        'guild_activity_reports',
        'guild_activity_report_rows',
        'guild_activity_weekly',
        'user_guild_preferences',
        'guild_memberships',
        'reward_schedules',
        'reward_schedule_items',
        'reward_campaigns',
        'reward_items',
        'reward_claims',
        'reward_audit_log',
      ];
      const parts = splitSchemaParts(CORE_SCHEMA_SQL);
      for (const statement of [...parts.tables, ...parts.indexes]) {
        if (rewardTables.some((t) => statement.includes(`EXISTS ${t}`)) || statement.includes('EXISTS idx_ga_') || statement.includes('EXISTS idx_reward_') || statement.includes('EXISTS idx_guild_memberships')) {
          execSchemaSql(handle, statement, 'guild-rewards');
        }
      }
      ensureSchemaColumn(handle, { table: 'reward_campaigns', col: 'channel_id', sql: 'ALTER TABLE reward_campaigns ADD COLUMN channel_id TEXT' }, 'guild-rewards');
      ensureSchemaColumn(handle, { table: 'reward_campaigns', col: 'message_id', sql: 'ALTER TABLE reward_campaigns ADD COLUMN message_id TEXT' }, 'guild-rewards');
    }
  },
  {
    version: 7,
    name: 'redeem_codes',
    up(handle) {
      execSchemaSql(handle, REDEEM_CODES_SCHEMA_SQL, 'redeem-codes');
    }
  },
  {
    // Additive: per-reason reports live beside code_usage so a 'used' usage
    // row is never overwritten by a report.
    version: 8,
    name: 'code_reports',
    up(handle) {
      execSchemaSql(handle, CODE_REPORTS_SCHEMA_SQL, 'code-reports');
    }
  },
  {
    version: 9,
    name: 'invitations',
    up(handle) {
      execSchemaSql(handle, INVITATIONS_SCHEMA_STATEMENTS.join(';\n'), 'invitations');
    }
  },
  {
    // Guild rewards moved from Sunday 18:00 UTC to Tuesday 00:00 -> Monday
    // 15:00 UTC. Rewrites legacy schedules and keeps future rounds open
    // through the new Monday deadline.
    version: 10,
    name: 'weekly_reward_timing',
    up(handle) {
      migrateWeeklyRewardTiming(handle);
    }
  },
  {
    // Events and tournaments no longer support draft status. Publish any
    // legacy draft rows so they are no longer hidden or blocked.
    version: 11,
    name: 'publish_event_drafts',
    up(handle) {
      handle.prepare("UPDATE events SET status = 'published' WHERE status = 'draft'").run();
    }
  },
  {
    // Where Winds Meet build DPS: link, snapshots and deduplicated builds.
    version: 12,
    name: 'wwm_builds',
    up(handle) {
      execSchemaSql(handle, WWM_SCHEMA_SQL, 'wwm-builds');
    }
  },
  {
    // Store-only DPS: site-computed result columns on wwm_build.
    version: 13,
    name: 'wwm_build_result',
    up(handle) {
      execSchemaSql(handle, WWM_SCHEMA_SQL, 'wwm-builds-result');
      ensureColumns(handle, WWM_RESULT_COLUMN_MIGRATIONS, 'wwm-builds-result');
      // Old-engine builds have no site result_json and wrong DPS; purge them.
      // wwm_snapshot has no FK but links via (user_id, build_fp) — remove its
      // rows for purged builds first so none dangle.
      handle.exec(`DELETE FROM wwm_snapshot WHERE build_fp IS NOT NULL AND EXISTS (
        SELECT 1 FROM wwm_build b
        WHERE b.user_id = wwm_snapshot.user_id AND b.build_fp = wwm_snapshot.build_fp AND b.result_json IS NULL
      )`);
      handle.exec('DELETE FROM wwm_build WHERE result_json IS NULL');
    }
  },
  {
    // Catalogue of WWM names/ids learned from profile scans.
    version: 14,
    name: 'wwm_catalogue',
    up(handle) {
      execSchemaSql(handle, WWM_SCHEMA_SQL, 'wwm-catalogue');
    }
  },
  {
    // Indexes for the 60s reward scheduler scans and promotion lookups.
    version: 15,
    name: 'reward_scheduler_indexes',
    up(handle) {
      execSchemaSql(handle, `
        CREATE INDEX IF NOT EXISTS idx_ga_reports_status_created ON guild_activity_reports (status, created_at);
        CREATE INDEX IF NOT EXISTS idx_reward_campaigns_status_closes ON reward_campaigns (status, closes_at);
        CREATE INDEX IF NOT EXISTS idx_reward_claims_status_expires ON reward_claims (status, reserved_expires_at);
        CREATE INDEX IF NOT EXISTS idx_reward_claims_item_status_claimed ON reward_claims (reward_item_id, status, claimed_at);
      `, 'reward-scheduler-indexes');
    }
  },
  {
    // Repair rounds saved with opens_at >= closes_at by the earlier timing
    // migration (existing opens_at was kept by COALESCE).
    version: 16,
    name: 'repair_reward_campaign_opens_at',
    up(handle) {
      repairRewardCampaignOpensAt(handle);
    }
  },
  {
    // Secondary indexes for hot lookups; drop the redundant beta_channel_reads
    // index (identical to its primary key prefix).
    version: 17,
    name: 'secondary_lookup_indexes',
    up(handle) {
      execSchemaSql(handle, `
        CREATE INDEX IF NOT EXISTS idx_chat_history_timestamp ON chat_history (timestamp);
        CREATE INDEX IF NOT EXISTS idx_image_descriptions_created_at ON image_descriptions (created_at);
        CREATE INDEX IF NOT EXISTS idx_reward_audit_claim_action_created ON reward_audit_log (claim_id, action, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_reward_schedule_items_schedule_guild ON reward_schedule_items (schedule_id, guild_id);
        CREATE INDEX IF NOT EXISTS idx_wiki_page_relations_from ON wiki_page_relations (from_page_id);
        CREATE INDEX IF NOT EXISTS idx_wiki_page_relations_to ON wiki_page_relations (to_page_id);
        CREATE INDEX IF NOT EXISTS idx_wiki_knowledge_proposals_page_status ON wiki_knowledge_proposals (page_id, status);
        CREATE INDEX IF NOT EXISTS idx_wiki_evidence_log_proposal ON wiki_evidence_log (proposal_id);
        DROP INDEX IF EXISTS idx_beta_channel_reads_user;
      `, 'secondary-lookup-indexes');
    }
  },
  {
    // The event scheduler looks for due reminders on every tick.
    version: 18,
    name: 'event_reminder_due_index',
    up(handle) {
      execSchemaSql(handle, 'CREATE INDEX IF NOT EXISTS idx_event_reminders_status_remind ON event_reminders (status, remind_at);', 'event-reminder-index');
    }
  }
];

// Columns added to one of these lists after its migration already ran would
// never reach that database, so the lists are checked on every start.
const COLUMN_LISTS = [
  CORE_COLUMN_MIGRATIONS,
  GUIDE_WIKI_COLUMN_MIGRATIONS,
  NOTIFICATION_COLUMN_MIGRATIONS,
  APP_LINK_CODE_COLUMN_MIGRATIONS,
  WWM_RESULT_COLUMN_MIGRATIONS
];

export function addMissingColumns(handle) {
  const added = [];
  for (const column of COLUMN_LISTS.flat()) {
    try {
      if (ensureSchemaColumn(handle, column, 'column-check') === 'added') added.push(`${column.table}.${column.col}`);
    } catch (err) {
      console.error(`[SchemaMigration] ${err.message}`);
    }
  }
  if (added.length) console.log(`[SchemaMigration] Added missing columns: ${added.join(', ')}`);
  return added;
}

export const SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1].version;

export function applySchemaMigrations(handle, opts = {}) {
  const result = runSchemaMigrations(handle, { migrations: SCHEMA_MIGRATIONS, ...opts });
  if (!opts.migrations) addMissingColumns(handle);
  return result;
}

export {
  execSchemaSql,
  ensureSchemaColumn,
  ensureSchemaVersionTable,
  getAppliedSchemaVersions,
  getSchemaVersion,
  runSchemaMigrations,
  splitSchemaParts,
  splitSqlStatements,
  SCHEMA_MIGRATIONS_TABLE
} from './runner.js';
export { ensureGuideContributorsPk } from './guideContributors.js';
export { repairRewardCampaignOpensAt } from './weeklyTiming.js';
export { CORE_SCHEMA_SQL, CORE_COLUMN_MIGRATIONS } from './core.js';
