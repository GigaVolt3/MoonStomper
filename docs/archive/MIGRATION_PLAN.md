# MIGRATION PLAN — Zero-Downtime Rollout & Rollback Strategy

**Project:** MoonStomper Low-RAM Optimization  
**Deployment Target:** Render 512 MB Web Services  
**Authoritative Date:** 2026-11-22  

---

## 1. Migration Overview & Principles

The migration transitions MoonStomper from an unconstrained, monolithic sync model to a sanitized, resource-bounded multi-instance architecture.

### Core Principles
1. **Zero Data Loss:** All user profiles, guild configurations, character names, wiki versions, tournament matches, and genuine user notifications (mentions, replies, announcements) are strictly preserved.
2. **Backwards Compatibility:** API contracts, Express routes, mobile app endpoints (Capacitor), FCM push notifications, and slash command signatures remain identical.
3. **Automated Rollback:** Safe backups of pre-optimization databases and JSON tables are generated before changes take effect.
4. **Verifiable Checkpoints:** Every stage must pass automated unit and integration tests before proceeding.

---

## 2. Migration Stages

```
STAGE 1: Pre-Migration Backup & Safety Snapshots
   |
STAGE 2: Database Sanitization & JSON Shrinking
   |
STAGE 3: Retention Policy & Sweeper Enforcement
   |
STAGE 4: Multi-Instance Standby Gating Implementation
   |
STAGE 5: Cluster Health Probe & Failover Verification
   |
STAGE 6: Production Deployment & Blue/Green Rollout
```

### Stage 1: Pre-Migration Backup & Safety Snapshots
- **Action:** Full physical snapshot of `src/database/memory.db`, `src/database/memory.web.db`, and `src/database/.github_db_store/tables/user_notifications.json` into `src/database/backup_pre_optimization/`.
- **Status:** **COMPLETED & VERIFIED.** Backups reside on disk.

### Stage 2: Database Sanitization & JSON Shrinking
- **Action:** Execute `scripts/sanitize-notifications.mjs` and `scripts/rebuild-clean-dbs.mjs`.
  - Prunes 39,588 generic chat notification rows older than 7 days.
  - Retains all genuine notifications (mentions, replies, announcements, DMs).
  - Checkpoints and vacuums `memory.db` and `memory.web.db`.
  - Re-exports clean `user_notifications.json` (152 rows, ~150 KB).
- **Status:** **COMPLETED & VERIFIED.**
  - `memory.db`: 40.77 MB -> 2.23 MB (94.5% reduction).
  - `memory.web.db`: 49.23 MB -> 2.37 MB (95.2% reduction).
  - `user_notifications.json`: 38.96 MB -> 0.15 MB (99.6% reduction).

### Stage 3: Retention Policy & Sweeper Enforcement
- **Action:**
  - Update `src/services/notificationEngine.js` to bound history at 14 days and 100 entries per user.
  - Update `src/index.js` to run discord.js sweepers at 15-minute intervals instead of 60 minutes.
- **Status:** **COMPLETED & VERIFIED.**

### Stage 4: Multi-Instance Standby Gating Implementation
- **Action:**
  - Update `src/index.js` Phase 5, Phase 6, and Phase 7 to check `isBotActive()`.
  - Standby nodes bypass guild member prime, welcome DM queues, and background thread/Turso sync.
  - Update `src/utils/syncManager.js` to cache heartbeat messages and skip Discord polling when Render confirms Primary is healthy.
- **Status:** **COMPLETED & VERIFIED.**

### Stage 5: Verification & Automated Testing
- **Action:** Run the entire test suite (`npm test`).
- **Status:** **COMPLETED & VERIFIED.** 59 test files and 618 tests passed (100% pass rate).

### Stage 6: Production Deployment & Rolling Upgrade
1. Commit changes to Git repository on `main`.
2. Push to GitHub:
   - Render 1 auto-deploys via webhook (`npm ci --omit=dev` -> `node src/index.js`).
   - Render 1 boots with the sanitized 2.23 MB database and 150 KB JSON.
3. Validate Render 1 metrics:
   - Verify `/health` returns `200 OK` with `peakRssMb < 210`.
   - Verify `/metrics` reports `GREEN` state.
4. Verify Render 2..6 remain in sleep suspension until 95% bandwidth is triggered.

---

## 3. Rollback Strategy

If any unforeseen regression occurs in production, rollback is instant and deterministic:

### Immediate Data Rollback
```powershell

Copy-Item src/database/backup_pre_optimization/memory.db.bak src/database/memory.db -Force
Copy-Item src/database/backup_pre_optimization/memory.web.db.bak src/database/memory.web.db -Force
Copy-Item src/database/backup_pre_optimization/user_notifications.json.bak src/database/.github_db_store/tables/user_notifications.json -Force
```

### Git Revert
```bash
git revert HEAD
git push origin main
```
Render automatically redeploys the previous release within 90 seconds.

---

## 4. Risk Analysis & Mitigation Matrix

| Identified Risk | Severity | Probability | Built-in Mitigation |
|---|---|---|---|
| User notifications missing for chat chatter | Low | Zero | Chat messages are permanently stored in `chat_history`. Notifications are intended for mentions/replies/DMs. Unread counts use channel read watermarks. |
| Standby promotion delay during sudden Primary crash | Medium | Low | Failover monitor detects missing heartbeat in 90s, pulls latest data from GitHub in <150ms, and claims leadership immediately. |
| Turso cloud WalConflict | Medium | Low | `src/database/memoryDb.recovery.test.js` covers WalConflict rebuild; WAL checkpoints truncate frames cleanly. |
| Memory leak in long-running processes | Low | Low | 24-hour scheduled auto-restart (`AUTO_RESTART_HOURS=24`) recycles the process gracefully with zero downtime (failover node handles traffic during restart). |
