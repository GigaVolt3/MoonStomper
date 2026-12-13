# Guild Activity Dataset and Dynamic Rewards - Final Plan

Status: Final plan v1
Date: 2026-12-12
Scope: Weekly guild activity verification from player screenshots, guild overview, and admin-defined dynamic rewards with first-come-first-serve (FCFS) reservations.

## 1. Problem

- Rewards depend on weekly guild activity points.
- There is no game API connection and no existing complete guild player dataset.
- Manually checking screenshots for 79-100 players every week does not scale.
- A claimant-submitted screenshot for self-verification is easy to fake and creates too much manual review.

Solution: Build the dataset once per week from full guild screenshots submitted by many players. Each screenshot contains up to 8 guild members. Extract structured data locally with libraries, match names to registered in-game names, confirm with the submitter, build a weekly consensus dataset, lock it, then run rewards from the locked dataset.

## 2. Locked decisions

| Topic | Final decision |
|---|---|
| Source of truth | Original full screenshot + structured extracted JSON + weekly consensus. No game API. |
| Rewards | Fully dynamic. No fixed reward count, no fixed threshold. Admins add reward items with name, quantity, description, and criteria. |
| Processing location | Discord bot upload and website upload: server-side processing. App and exe: inbuilt client-side processing. |
| OCR technology | Local libraries only as the base plan. No Groq. No cloud OCR. |
| Server extraction stack | `sharp` for fragmentation/upscale/preprocessing, `tesseract.js` for OCR, self-hosted traineddata (`eng`, `chi_tra`, `chi_hans`, `jpn`, lazy-loaded). |
| App extraction stack | Inbuilt mobile OCR library (benchmark chooses ML Kit Text Recognition or mobile ONNX PP-OCR). Same fragment/stitch/output spec. |
| Exe extraction stack | Inbuilt desktop OCR library (benchmark chooses Tesseract native, ONNX PP-OCR, or JS/WASM Tesseract if the exe shell is WebView-based). Same spec. |
| Upload image rule | Full screenshot only. No cropping, no editing, no heavy compression. Cropped or blurry images are rejected. |
| Storage rule | Store original image, fragment crops or crop references, raw extraction, normalized rows, confidence, provenance, hash, submitter, timestamp, and version links. Never discard the original after extraction. |
| Fragment method | Fragment image first, upscale/preprocess each fragment, extract per fragment with settings matched to the cell type, then stitch by fragment position and bounding boxes. |
| Name matching | Closed-world matching against registered in-game names for that guild. Multi-language OCR candidates scored against the registry. Low matches go to submitter confirmation dropdown. |
| Updates | A later screenshot creates a new versioned report and shows a diff preview. Old reports are never deleted. Field-aware precedence applies (Section 9). |
| Weekly lock | Updates and rewards derive from a locked weekly consensus snapshot. Post-lock changes require admin correction before rewards open; after claims start, corrections apply next week. |
| Surfaces | Same live reward/activity state in Discord, website, and app. Server owner/admins manage only their own Discord server. |
| Anti-fake basis | Consensus across distinct submitters/images + provenance trust level + stored original images + flagged-row review. Admins review flagged rows and winners, not every player. |

Items explicitly removed from earlier drafts:

- Fixed 4 rewards: removed. Quantity is per reward item.
- Fixed activity threshold: removed. Criteria are admin-defined per reward item.
- Groq vision extraction: removed.
- Cloud OCR.space: removed from base plan.
- Server re-processing app/exe images routinely: removed. App/exe process inbuilt.
- Client-side app OCR preview that server ignores: replaced by real inbuilt app/exe processing path producing the official client-extracted report.

## 3. Roles and permissions

All data is scoped by Discord guild/server ID. Permission checks happen server-side on every bot interaction, API route, and app request. Hiding a button in UI is never the security control.

| Role | How identified | Permissions |
|---|---|---|
| Server owner | Discord guild owner | Full control for own server: upload settings, weekly lock/unlock before rewards open, reward items, criteria, quantity, manual assign/remove with reason, reward manager delegation, audit log, exports, delete/cancel campaign per rules |
| Admin | Discord Administrator or ManageGuild, or guild-configured leader/admin role | Open/close campaign, publish reward items, release slots, mark distributed, disqualify, accept/reject corrections, view proof images, withdraw reports with reason |
| Reward manager (delegated officer) | Optional guild-configured role assigned by owner/admin | View lists and counters, mark distributed, release expired slots. Cannot change criteria after claims exist, cannot edit locked snapshot |
| Player/member | Authenticated Discord user who is a member of the guild | Submit screenshots, confirm diffs, withdraw own pre-lock report, view own eligibility/status, reserve an eligible reward item, join waitlist, confirm received |

Audit log records actor, role, action, target player/report/claim, before/after status, reason (optional for routine actions, required for manual overrides and corrections), timestamp, and guild ID.

Proof images, fragment crops, failed/flagged extractions, and manual notes are admin-only. Public Discord lists show names, guild activity, reward status, and queue position only.

## 4. Weekly lifecycle

```text
1. Week opens after guild reset.
2. Players upload full screenshots: Discord, website, app, or exe.
3. Processing location depends on source (Section 5):
   - Discord/website: server extraction job.
   - App/exe: inbuilt extraction, client submits structured JSON + original image.
4. Submitter sees extraction/diff preview and confirms, fixes names, or cancels.
   - Discord/website: server-generated preview.
   - App/exe: device-generated preview; server validates schema and computes diff against stored values without OCR.
5. Reports and rows are stored as draft weekly data with confidence and provenance.
6. Updates: later screenshots create new versions with diff preview (Section 9).
7. Deadline arrives or admin locks early:
   - Consensus calculated per player.
   - Weekly snapshot locked and immutable for rewards.
8. Guild overview published from locked snapshot: Discord, website, app.
9. Admin creates/publishes dynamic reward items for the campaign (can be prepared before lock, eligibility evaluated after lock).
10. Eligible players reserve reward items FCFS per item. Full items build waitlists.
11. Admin distributes rewards in-game, marks distributed, player confirms received where enabled.
12. Expiry/release/promotion runs until campaign closes.
13. Campaign closes. Counters show eligible, reserved, distributed, waitlisted, expired/released, disqualified, and did-not-claim.
14. Next week starts with a new unfilled weekly dataset. Previous weeks remain history.
```

Draft reward items may be prepared before lock. Eligibility counts and claiming become valid only after the referenced weekly snapshot is locked.

## 5. Submission channels and processing split

| Source | Image processing location | What client sends to server | Server OCR? |
|---|---|---|---|
| Discord bot | Server (bot process) | Attachment in Discord command/channel | Yes |
| Website dashboard | Server (dashboard backend) | Multipart file upload | Yes |
| App (mobile) | Inbuilt on device | Structured extraction JSON, original full image for storage/audit, image hash, engine/version/confidence metadata, optional fragment crops | No routine OCR |
| Exe (desktop) | Inbuilt on PC | Structured extraction JSON, original full image for storage/audit, image hash, engine/version/confidence metadata, optional fragment crops | No routine OCR |

Discord is server-processed because Discord users have no inbuilt MoonStomper processor in that flow. Website upload is server-processed per product decision. App/exe use onboard CPU, reducing server load and distributing work to the submitting device.

Trust levels stored on every report:

- `server_extracted`: Discord/website. Server read the pixels. Higher trust.
- `client_extracted`: app/exe. Device reported extracted values. Lower trust until corroborated.

Reward safeguards for client-extracted data:

- Image SHA256 in the JSON must match the received image bytes.
- Server validates schema version, field ranges, known vocabularies, registry name match, and confidence presence.
- Consensus uses distinct submitters/images as votes.
- A reward winner whose eligibility rests only on client-extracted reports needs either 2 agreeing independent reports or admin visual spot-check of the stored original image before distribution.
- Flagged or disputed client reports can be manually reviewed from stored images. Routine server re-OCR is not part of the app/exe path.

Shared endpoints concept:

- `POST /api/guilds/:guildId/activity/reports` - multipart image + metadata; server routes to queued extraction for Discord/web-equivalent uploads, or direct validated ingest for client-extracted submissions.
- `GET  /api/guilds/:guildId/activity/reports/:reportId/status` - job/report state.
- `POST /api/guilds/:guildId/activity/reports/:reportId/confirm` - accept extracted rows or diff update.
- `POST /api/guilds/:guildId/activity/reports/:reportId/withdraw` - withdraw own report before lock.
- Bot and app use equivalent interaction/API flows with the same authorization checks.

## 6. Upload rules shown to users

Exact instruction text for Discord, website, app, and exe upload screens:

> Upload FULL screenshot. Do NOT crop.
> Header tabs, full table header, all rows, right detail panel, and footer Members count must be fully visible. No row or column cut off.
> Use original resolution PNG if possible. No editing, filters, or heavy compression.
> Cropped or blurry image = auto rejected, upload again.

Validation before acceptance:

- Full guild page present: top `Guild Members` header, table header row, footer member counts.
- Left table and right detail panel both fully inside image.
- Image dimensions/aspect ratio match a registered template profile.
- Fragment border-touch check passes after segmentation (Section 7.4).
- OCR/extraction confidence sufficient per required row; unreadable rows flagged or rejected with a specific reason.
- Image hash computed and stored before duplicate processing.

Rejection messages must be specific, for example: `Right panel cropped - re-upload full screenshot`, `Row 3 text unreadable - upload original PNG`, or `Table footer missing - full screenshot required`.

## 7. Extraction specification (all processing locations)

The fragment map, stitch rules, and output schema are shared. Engines implement the same spec on server, app device, and exe.

### 7.1 Fragment map

Calibration starting point from the PC landscape sample (1920x1080 guild page). Coordinates are percentages of image width/height, scaled at runtime. Template profiles are versioned (for example `pc_landscape_v1`, future `mobile_portrait_v1`).

| Fragment | Region | Purpose |
|---|---|---|
| F0 header | Top tabs + table header strip | Confirm active tab and column order (`Last Week's Activity` before `Weekly Hero's Realm Clears`) |
| F0 footer | Footer strip above bottom controls | Parse `Members 79/80`, `Apprentice 20/20`; page completeness |
| F1-F8 rows | Left table body, split into equal row bands between header and footer | One full-width row fragment per visible member |
| F1a-F8a digit sub-crops | Activity and Hero Clears columns inside each row | Authoritative digit reads and cross-check against full-row OCR |
| F9 card header | Top of right player card | Selected player name, guild name (`Midnight Blades` in sample), position badge, avatar level |
| F10-F15 personal lines | Right card `Personal Info`, one fragment per line | Region, Language, Days Joined, Weekly Activity, Weekly Treasure Tokens, Total Treasure Tokens |
| F16-F19 realm lines | Right card `Guild Hero's Realm`, one fragment per line | Weekly Clears, Last Week's Clears, Skyward Bond, Highest Floor |

Excluded from OCR: avatars (noise), top navigation beyond validation, bottom game controls. The visible screen ID at bottom-left may be stored as screenshot metadata when readable, but is never required for eligibility.

### 7.2 Preprocessing and upscaling

Per fragment (`sharp` on server/exe-webview, equivalent image library on mobile):

1. Extract fragment with margin padding so no glyph touches the crop edge.
2. Limit huge inputs first (server working width cap) to control memory.
3. Upscale text fragments: typically 2x for card/table text, up to 3x for small name/digit cells. Benchmark tunes exact factors; never upscale blur into invented detail.
4. Grayscale, normalize contrast, sharpen.
5. Add white quiet-zone padding after any inversion so Tesseract sees black text on white.
6. Dark selected row and white-on-color position badges also run an inverted variant; keep the higher-confidence read.

### 7.3 OCR settings by fragment type

| Fragment type | Engine settings | Parsing |
|---|---|---|
| Full row F1-F8 | English, page segmentation for single line, word boxes + confidence | Anchor parsing: level token, `Online`/`Offline` token, then activity digits, then hero clears digits |
| Digit sub-crops | English, single-line/single-word mode, charset whitelist `0123456789` | Integer parse; cross-check full-row numbers |
| Name portion | English first; lazy multi-language worker (`chi_tra`, `chi_hans`, `jpn`) only for low-match rows | Candidate scoring against registered guild names (Section 7.5) |
| Position badge | English single-line, inverted variant for white-on-color badges | Nearest known guild position vocabulary |
| Online status | English tokens; optional green-dot pixel check before grayscale on server/exe | `Online` or `Offline and duration text` |
| Right card lines | English page mode, split label/value by x-position | Known label dictionary; numeric values re-read with digit whitelist sub-crops |
| Empty value (for example Skyward Bond) | Confidence + blank crop check | Store `null` meaning visibly blank, distinct from missing |

Server implementation uses 1 table pass + 1 card pass as the default (word boxes grouped into rows/columns), with digit/CJK/inverted fallbacks only on flagged cells. See Section 8.

### 7.4 Fragmented-text error handling

Four layers, in order:

1. **Prevention:** cuts placed in zero-ink gutters using pixel projection over the table/card regions (separator lines and inter-column whitespace), plus 15-30px overlaps and padding. Fixed templates are calibration, gutter detection adapts cuts to actual blank space.
2. **Border-touch detection:** dark pixels touching a fragment edge mean text was cut. The fragment is automatically expanded to a clean white margin and re-extracted.
3. **Recovery:** the same fragment runs variants (normal/inverted, 2x/3x, alternate segmentation modes). Word bounding boxes are mapped back to global image coordinates and merged; duplicates keep the highest-confidence read. One damaged pass does not define the result.
4. **Constrained correction:** candidates snap to closed vocabularies - registered names, known positions, `Online`/`Offline`, fixed right-card labels, digit ranges. Spaces inside numbers are removed before integer parsing (`6 145` -> `6145`) with range validation.

Source-damaged text (blur, overlay occlusion such as a floating tag covering a name edge, cut-off rows in the original upload) cannot be invented by upscaling. It is handled by low-confidence flagging, submitter confirmation for that cell, rejection/re-upload request, and consensus from other screenshots where the same player appears uncovered.

### 7.5 Name matching (closed world)

Registry source: registered in-game names per guild from MoonStomper profiles.

1. Normalize with Unicode NFKC, trim/collapse whitespace, case-fold for Latin comparison, retain CJK characters.
2. Score English OCR candidate against all registry names (edit-distance/similarity).
3. If score is low, run CJK-capable OCR on that name fragment only. Candidate set includes English text, CJK text, and concatenations (handles mixed-script names where one worker reads the Latin part and another reads the CJK part).
4. Best registry candidate above threshold auto-matches. Below threshold, the row is flagged and the submitter selects the correct registered name from a dropdown in the confirm/diff screen. No free-typing CJK required.
5. Unmatched names are stored raw with `matched_user_id = null` and excluded from rewards until resolved by submitter or admin.

### 7.6 Stitching rules

1. Row fragment index is the primary grouping key for table fields.
2. X-position of words/digit crops inside the row decides the field (`last_week_activity` vs `hero_realm_clears`). OCR reading order is never trusted for column assignment.
3. Selected-row linkage: the dark/highlighted row must match the right card subject by name, position badge, and level. Match merges card fields into that player's record. Mismatch flags the report for review; fields are not merged blindly.
4. Card fields for non-selected players stay `null` until a screenshot shows them selected.
5. Left-table `last_week_activity` and card `weekly_activity_current` are separate fields and are never merged or overwritten by each other.
6. Header/footer fragments validate template profile and completeness. Different header order = wrong template = reject for recalibration.
7. Validation after stitching: activity integer in range, hero clears small integer, level integer, status known, badge in known list or flagged, card linkage consistent. Failures flag specific cells, not the whole report, unless the template itself fails.

### 7.7 Output report format

Every processing location emits the same schema (versioned). Example from the proper PC sample, Volt-Z merged record inside a report wrapper:

```json
{
  "schema_version": 1,
  "guild_id": "DISCORD_GUILD_ID",
  "week_key": "2026-W50",
  "source": "discord | website | app | exe",
  "processing_location": "server | client",
  "trust_level": "server_extracted | client_extracted",
  "extractor": {
    "engine": "tesseract.js | mlkit | onnx_ppocr | tesseract_native",
    "version": "ENGINE_VERSION",
    "template_profile": "pc_landscape_v1"
  },
  "image_sha256": "HEX",
  "submitted_by": "DISCORD_USER_ID",
  "submitted_at": "ISO_TIMESTAMP",
  "page": {
    "active_tab": "Guild Members",
    "members_footer": "79/80",
    "apprentice_footer": "20/20"
  },
  "rows": [
    {
      "row_index": 1,
      "name_raw": "Volt-Z",
      "matched_user_id": "DISCORD_USER_ID",
      "name_match_confidence": 0.99,
      "position": "Army Breaker",
      "level": 100,
      "online_status": "Online",
      "online_raw": "Online",
      "last_week_activity": 6145,
      "hero_realm_clears": 2,
      "is_selected": true,
      "cell_confidence": {"name": 0.98, "activity": 0.99},
      "card": {
        "guild_name": "Midnight Blades",
        "region": "Southeast Asia",
        "language": "English",
        "days_joined_raw": "286d",
        "weekly_activity_current": 4155,
        "weekly_treasure_tokens": 2590,
        "total_treasure_tokens": 130305,
        "weekly_clears": 2,
        "last_week_clears": 3,
        "skyward_bond": null,
        "highest_floor": 19
      }
    }
  ],
  "supersedes_report_id": null
}
```

Low-confidence cells carry their confidence and flag state in the stored row. The submitter confirm screen shows values next to the zoomed fragment/original so errors are visible before acceptance.

## 8. Server resource strategy (Discord/website path)

Server processing must fit limited CPU/RAM (single-process bot + dashboard). Strategy:

- **Two main OCR passes typical:** one table-region pass, one card-region pass, using word boxes/confidence. Digit-whitelist, inverted, and CJK passes run only on flagged cells. Typical total: 2 passes. Worst case: about 6 small passes. Never 48 full cell OCRs by default.
- **Crop before OCR:** avatars, navigation, and background are excluded. Oversized inputs are downscaled before processing.
- **One worker session per image:** server creates the English Tesseract worker once per image, reuses it across passes/fallbacks, then terminates it. CJK worker starts only if flagged name crops exist, after the English worker terminates. Never two workers at once.
- **Serialized async queue:** uploads are acknowledged immediately, then processed one job at a time in the background. Job state persists in the database (`queued`, `processing`, `awaiting_confirm`, `accepted`, `flagged`, `failed_retry`, `rejected`, `withdrawn`, `superseded`). Existing patterns to reuse: serialized OCR chain and memory-pressure gate in `src/utils/ocrService.js` / `src/utils/mediaHandlers.js`, and serialized guild task queue style in `src/utils/rosterSync.js`.
- **Checkpoint after each pass:** rows are saved after the table pass; card pass can retry independently without repeating table OCR.
- **Dedupe before OCR:** SHA256 of image bytes. Duplicate uploads link to the existing report/job instead of reprocessing.
- **Memory discipline:** one fragment buffer at a time, no retained fragment arrays, worker timeout with forced termination and job retry, memory-pressure deferral before starting a job.
- **Rate limiting:** per-user cooldown and upload size/type limits on website (existing rate-limit/multer patterns) and bot command cooldowns. Admin-configurable per guild.
- **Weekly deadline, not realtime:** queued jobs drain during idle periods. Discord interaction replies are deferred/acknowledged first; results arrive by follow-up message, DM, or dashboard status update.

App/exe inbuilt processing distributes CPU to submitters' devices, so server load scales only with Discord/website submissions.

## 9. Updates, versioning, and consensus

### 9.1 Update flow (new screenshot later in the week)

1. Player uses `Submit Updated Screenshot` (app/web/exe) or drops a new screenshot in the Discord flow.
2. Processing follows the source path in Section 5.
3. Diff preview compares stored current values vs new extraction:
   - Changed fields highlighted (for example `Weekly Activity 4155 -> 5200` on the card).
   - Newly filled fields shown (card was `null`, now selected screenshot provides card details).
   - Conflicting static fields shown as conflicts, not silent replacements.
4. Submitter chooses `Replace with new` or `Keep current`. Name fixes use the registered-name dropdown.
5. On replace: new report is stored with `supersedes_report_id` pointing to the submitter's previous report for the affected rows. Old reports remain stored with status `superseded` (or `withdrawn` if explicitly withdrawn).

### 9.2 Field precedence

| Field class | Fields | Rule |
|---|---|---|
| Static completed-week | `last_week_activity`, `last_week_clears` (card), region, language, position changes flagged | Consensus (mode/median) across distinct reports decides. A later upload does not automatically win. Agreement clusters win; outliers are flagged with both images available to admins. |
| Progress current-week | `weekly_activity_current`, `weekly_treasure_tokens`, `total_treasure_tokens`, `weekly_clears`, `highest_floor`, `days_joined` | Latest accepted timestamp wins, provided values are monotonic or explained. A decrease flags the change for review instead of overwriting silently. |
| Fill-in | Card fields previously `null` | First accepted value fills it; later values follow the static/progress rule above. |
| Volatile display | Online status, selected row | Latest accepted report per player view; not used for reward criteria unless an admin explicitly configures online status as criteria (discouraged). |

### 9.3 Consensus calculation

- Inputs: accepted (non-withdrawn, non-superseded-for-that-submitter) reports in the same `guild_id + week_key`.
- One vote per distinct submitter per player-field: a submitter's latest accepted report is their vote. Re-uploading variants cannot multiply votes.
- Exact duplicate images are deduped by hash before voting.
- Static fields: mode, then median tie-break; disagreement spread beyond tolerance flags the player-week for admin review.
- Progress fields: latest accepted value among voting reports, with decrease/outlier flags.
- Every consensus value stores: source report IDs, distinct submitter count, agreement count, spread/confidence, chosen rule, and calculation timestamp.
- Consensus with a single source remains usable for overview, but reward distribution safeguards in Section 5 apply (corroboration or admin image check for client-extracted-only eligibility; flagged consensus requires admin acceptance before claiming opens for that player).

### 9.4 Lock rules

| Moment | User update | Admin correction |
|---|---|---|
| Before weekly lock | Allowed with diff preview | Allowed |
| After lock, before campaign claims open | Blocked for rewards; may be stored as pending for next week UI | Allowed: accept/reject with reason, snapshot version increments, announcement/overview refreshed, affected players notified |
| After claims reserved | Blocked for this week; stored pending for next week | Does not displace reserved slots. Correction applies to waitlist/next campaign only unless owner cancels and recreates the campaign before distribution, with audit and announcements |

Lock action: admin/owner action or automatic at configured deadline. Locking freezes snapshot version referenced by campaigns. Unlock is allowed only before claims open and is audit-logged.

## 10. Data model

All tables include `guild_id` (Discord server ID) and timestamps. All queries are guild-scoped.

### 10.1 `guild_activity_reports`

One submitted screenshot and its extraction job/report lifecycle.

Key fields: `id`, `guild_id`, `week_key`, `submitted_by`, `source` (`discord|website|app|exe`), `processing_location` (`server|client`), `trust_level`, `extractor_engine`, `extractor_version`, `template_profile`, `image_sha256` (unique per guild + hash for dedupe), `image_storage_ref`, `raw_extraction_json`, `overall_confidence`, `status`, `supersedes_report_id`, `superseded_by_report_id`, `withdrawn_by/at/reason`, `created_at`, `accepted_at`.

Statuses: `queued`, `processing`, `awaiting_confirm`, `accepted`, `flagged`, `rejected`, `failed_retry`, `superseded`, `withdrawn`.

### 10.2 `guild_activity_report_rows`

One extracted table row from a report, plus optional merged card for the selected row.

Key fields: `id`, `report_id`, `guild_id`, `week_key`, `row_index`, `name_raw`, `matched_user_id` (nullable), `name_match_confidence`, `name_resolution` (`auto|submitter|admin|unmatched`), `position`, `level`, `online_status`, `online_raw`, `last_week_activity`, `hero_realm_clears`, `is_selected`, `card_json` (nullable, Section 7.7 fields), `cell_confidence_json`, `fragment_refs_json`, `flagged_fields_json`, `corrected_fields_json`.

Unique: `(report_id, row_index)`.

### 10.3 `guild_activity_weekly` (consensus snapshot rows)

One row per guild + week + matched player, computed from accepted report rows. The locked version is the reward source of truth.

Key fields: `guild_id`, `week_key`, `user_id` (nullable until matched), `ign_registered`, `position`, `level`, `online_status`, `last_week_activity`, `hero_realm_clears`, `card_json` (consensus/filled card fields), `activity_rank`, `consensus_status` (`draft|locked|flagged`), `distinct_submitters`, `agreeing_reports`, `disagreement_notes`, `source_report_ids_json`, `last_updated_at`, `locked_at`, `snapshot_version`.

Unique: `(guild_id, week_key, user_id)` where user matched. Unmatched rows remain in reports only and never enter rewards.

### 10.4 `reward_campaigns`

One weekly reward run referencing a locked snapshot version.

Key fields: `id`, `guild_id`, `week_key`, `snapshot_version`, `title`, `description`, `status` (`draft|open|distributing|closed|completed|cancelled`), `allow_multiple_rewards` (bool), `allow_waitlist` (bool, default true), `reserve_expiry_hours`, `promoted_confirm_hours`, `opens_at`, `closes_at`, `created_by`, `created_at`.

### 10.5 `reward_items` (dynamic rewards - no fixed count/threshold)

Admin-created reward definitions. Quantity and criteria are per item.

Key fields: `id`, `campaign_id`, `guild_id`, `name`, `description`, `quantity_total`, `criteria_json`, `sort_order`, `status` (`draft|active|paused|closed`), `created_by`, `updated_by`, timestamps.

Criteria JSON shape:

```json
{
  "logic": "AND",
  "conditions": [
    {"field": "last_week_activity", "op": ">=", "value": 5000},
    {"field": "hero_realm_clears", "op": ">=", "value": 1}
  ]
}
```

Supported fields (server whitelist only):

- Numeric from consensus table row: `last_week_activity`, `hero_realm_clears`, `level`, `activity_rank`
- Enum: `position` with `=` or `in` against known guild positions
- Numeric from card fields (sparse coverage; builder warns about coverage percent): `days_joined_days`, `weekly_activity_current`, `weekly_treasure_tokens`, `total_treasure_tokens`, `weekly_clears`, `last_week_clears`, `highest_floor`

Operators: `>=`, `<=`, `=`, `in` (position only). Logic: `AND` (default) or `OR` across conditions. Missing card field = condition not met; preview shows eligible count so admins see the effect before publishing.

### 10.6 `reward_claims`

One player's claim on one reward item.

Key fields: `id`, `campaign_id`, `reward_item_id`, `guild_id`, `user_id`, `ign_registered`, `eligibility_snapshot_json` (consensus values and criteria result at claim time), `status`, `queue_kind` (`slot|waitlist|standby`), `slot_number` (nullable), `waitlist_position` (nullable, computed), `claimed_at`, `reserved_expires_at`, `promoted_at`, `distributed_by/at`, `received_confirmed_at`, `released_by/at/reason`, `disqualified_by/at/reason`, `source` (`self|manual_override`).

Unique: `(reward_item_id, user_id)`.

Claim statuses: `reserved`, `pending_confirmation` (promoted from waitlist, not yet confirmed), `waitlisted`, `distributed`, `received`, `expired`, `released`, `disqualified`, `cancelled`.

### 10.7 `reward_audit_log`

Append-only: `id`, `guild_id`, `campaign_id`, `reward_item_id`, `claim_id`, `actor_id`, `actor_role`, `action`, `target_user_id`, `before_status`, `after_status`, `reason`, `metadata_json`, `created_at`.

Report corrections, lock/unlock, manual slot changes, withdrawals, and disqualifications also write audit entries (report audit may share this table with entity type fields or a sibling table; one audit surface in admin UI either way).

## 11. Rewards: eligibility, FCFS, lifecycle

### 11.1 Eligibility evaluation

For each active reward item, eligibility is computed from the locked snapshot row:

1. Player must be matched to a registered IGN in that guild/week.
2. All criteria conditions evaluated against consensus values (Section 10.5). No whitelist field, no evaluation.
3. Flagged consensus rows cannot claim until an admin accepts the flag resolution.
4. Manual override eligibility is allowed by owner/admin with required reason; stored in `eligibility_snapshot_json` and audit log.

Admin builder shows a live dry-run eligible count before publishing an item. Evaluation is read-only.

### 11.2 FCFS reservation per item

Each reward item is an independent pool: own quantity, own slot queue, own waitlist.

- Player action (Discord button/select flow, website, app): `Reserve Reward` on an item card where the player is eligible and the item is active.
- Claim executes in one database transaction: verify campaign/item active, re-verify eligibility snapshot, verify `allow_multiple_rewards` constraint, then assign next slot if `reserved+pending+distributed count < quantity_total`, otherwise assign a queue place by claim timestamp. When every slot is already taken/marked, the application is always accepted as **standby** (`status = waitlisted`, `queue_kind = standby`) even if the campaign waitlist is disabled - standby players get next priority when a slot frees before close.
- Campaigns may open **before** the weekly snapshot locks. Claims then record as `applied` (membership gate still applies); at lock time applications are evaluated in application-time order per item - eligible applicants take slots then waitlist, others become `not_eligible` with the reason stored. If the snapshot is already locked, claims reserve/waitlist immediately as above.
- One claim per `(reward_item, user)`. Repeat clicks return the existing claim state (button becomes disabled `Reserved - Slot #N` / `Waitlist #N`).
- If `allow_multiple_rewards = false`, a user with any active claim in the campaign cannot reserve another item; UI explains which item they hold.
- Two ranked views are shown without conflation: activity ranking (points order) and reservation queue (claim timestamp order). Slot allocation follows reservation queue only.

### 11.3 Expiry, promotion, distribution

- Reserved claim gets `reserved_expires_at = claimed_at + reserve_expiry_hours` (campaign setting). Claims reserved via lock-time evaluation of pre-lock applications get their expiry from the evaluation moment.
- Expiry/release/disqualification frees the slot. The earliest queued claim for the same item (waitlist or standby) moves to `pending_confirmation` with `promoted_confirm_hours` to confirm; confirmation converts it to `reserved` with a fresh expiry. If the window lapses, promotion passes to the next player in line. Promotion also runs when the campaign waitlist is disabled, so standby still advances.
- Admin action `Mark Distributed` (in-game reward given outside the system) sets `distributed`. Player then sees `Confirm Received` where that campaign setting is enabled; confirmation sets `received`. Campaign completion counts distributed items regardless of player confirmation if the setting is off (admin decision, Section 14).
- Admin release/disqualify requires reason for disqualification; release reason optional but logged. Affected waitlist player is notified.
- Campaign closes at `closes_at`, when owner/admin closes it, or when all items are fully distributed/received. Closing converts remaining `reserved/pending` claims per setting: default expire-and-promote is disabled after close, unconfirmed holds become `expired`, waitlist becomes inactive. Counters remain visible in history.

### 11.4 Admin editing rules for reward items

- Add item (`+ Add Reward`) allowed in draft and while campaign is open. New items evaluate eligibility from the locked snapshot immediately.
- Before any claim exists on an item: name, description, quantity, and criteria editable.
- After claims exist: name/description editable; quantity may increase (new slots trigger waitlist promotion) but may not decrease below the number of non-released claims; criteria locked (create a new item instead of changing rules mid-claim).
- Pause item: stops new reserves, existing claims unaffected.
- Duplicate item button: copies name/quantity/criteria/description/sort from an existing item (weekly setup speed).
- Manual assign: owner/admin can create a claim for an ineligible or unregistered-edge-case player with required reason (`source = manual_override`). Normal FCFS transaction still assigns slot/waitlist correctly.

### 11.5 Recurring campaigns (optional, fully customizable)

Rewards are not fixed one-off or fixed weekly. An admin may optionally define a **schedule** (recurring template). Each run generates a new campaign that snapshots copies of the template's reward items, so editing a template only affects future occurrences.

Schedule fields (owner/admin managed, per guild):

- `recurrence_type`: `none` (one-off at start_at), `daily`, `weekly`, `custom_weekdays`, `monthly_day`, `monthly_weekday`
- `recurrence_interval`: every N days/weeks/months (for example every 2 weeks)
- `custom_weekdays`: ISO weekdays Mon=1..Sun=7 for custom weekly patterns (for example Mon/Wed/Fri)
- `monthly_day_of_month` (1-31, clamped to month end) or `monthly_ordinal` (1,2,3,4,-1=last) + `monthly_weekday`
- `timezone` (IANA, for example `Asia/Kolkata`) and `run_time` HH:MM wall-clock start time in that timezone (DST-aware via Intl rules)
- `start_at`, optional `end_at`, optional `max_occurrences`
- `open_delay_hours`: campaign opens this long after the occurrence time
- `duration_hours`: campaign auto-close window after opening (null = manual close)
- `dataset_week_offset_weeks`: which locked dataset week the campaign uses relative to the occurrence week (default -1 = previous ISO week for a Monday-after-lock run)
- `auto_open`: generated campaign opens immediately if its snapshot is locked, otherwise stays draft
- `snapshot_wait_mode`: `wait` (generate draft, open after lock) or `skip` (skip occurrence if snapshot is not locked at generation time)
- Per-occurrence copied settings: `allow_multiple_rewards`, `allow_waitlist`, `reserve_expiry_hours`, `promoted_confirm_hours`, `confirm_received_required`
- `title_template` / `description_template` with placeholders `{date}`, `{week}`, `{time}`, `{guild}`, `{count}`
- Template reward items (`reward_schedule_items`): name, quantity, criteria, description, sort order - edited with the same `+ Add Reward` builder, copied into each generated campaign

Generation engine (`generateCampaignsForSchedule` / `generateDueCampaigns` / `runRewardScheduler` in `src/database/rewardDb.js`, pure date logic in `src/services/rewardEngine.js`): computes occurrences from `start_at`, generates only the latest due occurrence per scheduler run (no historical flood after downtime), dedupes by unique `occurrence_key` (schedule id + occurrence instant), tracks `occurrence_count`, `last_generated_at`, `next_run_at`, and supports pause/resume via `enabled`. Scheduler is wired into bot startup (Background phase in `src/index.js` via `src/services/rewardScheduler.js`, 60s tick: campaign generation, due closes, claim expiry/promotion, weekly build+lock after the submission deadline).

Submission deadline (proof cutoff), default and customizable per schedule/guild config:

- Default: **Sunday 18:00 UTC** (`submission_deadline_weekday=0` JavaScript Sunday, `submission_deadline_time=18:00`, `submission_deadline_timezone=UTC`)
- Customizable: weekday (0=Sunday .. 6=Saturday), HH:MM time, IANA timezone - independent of schedule timezone so a guild can run campaigns in local time but close proofs on Sunday 18:00 UTC
- Window semantics: for a week_key, proof submissions are open from the previous week's deadline instant until this week's deadline instant (exclusive). Weekly snapshot locking is aligned to this deadline; after it, user updates follow the post-lock correction rules in Section 9.4
- Helpers: `getSubmissionDeadline(weekKey, config)`, `getSubmissionWindow(weekKey, config)`, `isSubmissionOpenAt(instant, weekKey, config)`

Implementation status: schedule tables, generation, criteria evaluation, claims lifecycle, expiry/promotion, counters and CSV implemented in `src/database/rewardDb.js` + `src/services/rewardEngine.js` with integration tests (fresh-schema schedule generation, FCFS claim, waitlist promotion, distribute/receive, criteria lock, cross-guild isolation, pause). Discord/website/app reward surfaces remain Phase 6.

### 11.6 Counters (got vs did-not-get)

Per item and campaign totals, shown in Discord embed, website admin page, and app admin view:

- Eligible count, quantity total, reserved, pending confirmation, waitlisted
- Distributed, received/confirmed
- Remaining slots
- Expired, released, disqualified, cancelled
- Did-not-claim: eligible minus users with any claim for that item at close

CSV export for owner/admin: item, player IGN, user ID, activity values, criteria met, queue/slot, status timeline. Export is owner/admin only.

## 12. Surfaces

### 12.1 Discord

- Dedicated activity channel flow: drop screenshot -> bot acknowledgement -> extraction/diff preview embed with `Confirm`, `Replace`, `Keep current`, and name-fix select where needed. Server-processed flow returns when the queued job finishes (follow-up message/DM).
- `/guild-activity` slash surface: submit status, my status, weekly overview (ephemeral or channel post per guild setting).
- Campaign announcement: one message per campaign, embed rebuilt/edited on every claim state change (debounced for Discord rate limits). Per item sections: name, plain-language criteria, progress (`Reserved 2/5`), reserved names with activity and claim time, waitlist count/top entries.
- Claim interaction: reward item select menu when items exceed button limits, then Reserve/Confirm button. Deep link to website/app player view.
- Notifications: DM on reserve success, waitlist promotion, expiry warning where feasible, distribution; channel message when campaign opens/closes and when all slots fill.

### 12.2 Website dashboard

New guild module (pattern follows existing guild events/dashboard modules):

- Upload page: drag/drop multiple full screenshots, per-file job status, extraction preview grid with original-image zoom and per-cell flags, name dropdown fixes, diff view for updates.
- Guild overview page: weekly locked/draft datasets, sortable/searchable player table (all stored fields), week selector, per-player history timeline (versions, sources, confidence), coverage stats (matched players, card coverage).
- Rewards management page (owner/admin): campaign setup, `+ Add Reward` builder with criteria rows and live eligible-count preview, per-item counters, claim list with actions (distribute, release, disqualify, manual assign), flagged consensus queue, audit log, CSV export.
- Player rewards view: reward cards with own values vs requirements, progress, Reserve/Waitlist/Reserved/Confirm Received button states, claim history.

### 12.3 App and exe

- Player: activity status card (`Last updated`, version count), `Submit/Update Screenshot` with inbuilt extraction preview and diff confirmation on device, rewards tab with per-item cards and button states identical to website.
- Admin (role-gated by server response, not UI hiding): guild overview list, reward item list, simplified `+ Add Reward` builder (same API), distribute/release actions, counters.
- Exe uses the same account/API surface as app. Desktop inbuilt extraction engine is chosen in the benchmark phase based on the exe shell in use.

All surfaces read the same server state. Discord embed is the public guild-visible summary; website/app are the live detailed source for the individual player and admins.

## 13. Implementation phases

### Phase 0 - Benchmark prototype (gate for engine choices)

- Collect labeled sample screenshots (PC landscape sample is the first fixture; add mobile samples if mobile submissions must be supported in v1).
- Ground truth per sample: every row field, selected card fields, names in all languages present.
- Test server pipeline (`sharp` + `tesseract.js` with the Section 7 spec) offline: report per-field accuracy/confidence, CJK name match rate with candidate scoring, digit accuracy after whitelist fallback, runtime and peak RSS per image.
- Test app candidate engine and exe candidate engine on identical samples with the same scoring sheet.
- Exit criteria: choose engine per platform, template profile coordinates, upscale factors, confidence thresholds, and fallback triggers. If Tesseract name accuracy fails gate on server, evaluate local RapidOCR/ONNX as a library alternative (still no cloud/Groq) before building UI.

### Phase 1 - Data model and server extraction service

- Migrations for tables in Section 10.
- Shared extraction spec constants (fragment profiles, vocabularies, criteria whitelist) in one module.
- Server extraction service: template validation, gutter segmentation, fragment preprocessing, table+card passes, flagged-cell fallbacks, stitching, registry matching, confidence output.
- Async job queue with dedupe, checkpoints, worker lifecycle, timeouts, and memory-pressure deferral (Section 8).

### Phase 2 - Discord and website submission flows

- Discord submission (command + channel listener), preview/confirm/diff interactions, name-fix selects, status notifications.
- Website upload page and report APIs, preview grid, confirm/diff/withdraw flows.
- Weekly draft dataset assembly from accepted reports (Section 9.3) and lock action.

### Phase 3 - App and exe inbuilt extraction

- Implement shared fragment/stitch/output spec in app and exe engines chosen in Phase 0.
- Ingest API validation: schema version, ranges, vocabularies, image hash match, confidence presence, registry matching server-side on reported names (string match only, no OCR).
- Provenance `client_extracted` and corroboration rules enforced in consensus/reward eligibility.

### Phase 4 - Guild overview

- Website overview page (week selector, search/sort/filter, player history).
- App overview list/detail.
- Discord weekly overview post/command from locked snapshot.
- Coverage and confidence indicators (matched %, card coverage %, flagged count).

### Phase 5 - Dynamic rewards backend

- Campaigns and reward items CRUD with criteria evaluator and dry-run eligible count.
- Claims with atomic per-item FCFS allocation, waitlist, expiry/promotion scheduler, distribute/received flow, manual override, audit log, CSV export.
- Snapshot locking integration: campaigns reference locked snapshot version; post-lock correction rules from Section 9.4.

### Phase 6 - Reward surfaces and notifications

- Discord announcement embed with live edits and claim interactions.
- Website rewards management and player views.
- App rewards tab and admin entry points.
- DM/channel notifications for reserve, promotion, distribution, open/close.

### Phase 7 - Hardening

- Cross-tenant permission tests (owner/admin of guild A cannot access guild B data or actions).
- Race test: simultaneous reserve clicks on last slot produce exactly one slot claim and ordered waitlist.
- Lock/update tests: diff precedence, per-submitter vote rule, post-lock correction paths.
- Cropped/blurry rejection tests and CJK/mixed-script matching tests from benchmark fixtures.
- Memory/timeout soak: queue flood test on target-sized environment, worker termination, checkpoint recovery.
- Rate-limit and cooldown verification on bot and web upload paths.

## 14. Configuration per guild (admin/owner settings)

- Weekly lock day/time and automatic vs manual lock
- Submission window (reset time to lock deadline); proof deadline defaults to Sunday 18:00 UTC (`submission_deadline_weekday/time/timezone`), customizable per schedule/guild (Section 11.5)
- Recurring schedule options per template: recurrence type/interval/weekdays/monthly rule, timezone, run time, start/end, max occurrences, open delay, duration, dataset week offset, auto-open, snapshot wait mode, title/description templates (Section 11.5)
- Upload cooldown per user and max reports per user per week (consensus vote still latest-per-submitter)
- Reserve expiry hours (`reserve_expiry_hours`)
- Promoted waitlist confirmation window (`promoted_confirm_hours`)
- `allow_multiple_rewards` per campaign (default off)
- `allow_waitlist` per campaign (default on)
- Player confirm-received required to complete a claim (default on for distributed claims; campaign can complete on admin distribute)
- Criteria default logic for builder (`AND` recommended)
- Delegated reward-manager role(s)
- Announcement channel and overview channel

## 15. Remaining decisions (not blockers for Phase 0-1)

1. Reserve expiry and promoted-confirmation durations.
2. `allow_multiple_rewards` default per new campaign.
3. Confirm Received required, or admin Mark Distributed completes the claim.
4. Mobile portrait template in v1, or PC landscape only for v1 with mobile as Phase 0.5 fixture.
5. Exact weekly lock day/time and submission window length (proof deadline default decided: Sunday 18:00 UTC, customizable - Section 11.5).
6. Whether online status may ever be used as reward criteria (recommended: no).

## 16. Risks and honest limitations

- No game API exists in this plan. Truth is bounded by submitted screenshots. Mitigations are consensus, provenance, stored originals, and winner/flag review - not absolute prevention of a forged screenshot. A forged image accepted by multiple independent submitters is out of scope.
- Client-extracted reports (app/exe) trust the device engine output. Hash binding, schema validation, consensus, and spot-checks reduce risk; they do not cryptographically prove extraction honesty on a modified client.
- UI template changes by the game break fragment profiles. Mitigation: versioned template profiles, header/footer validation, benchmark fixtures per profile, extractor version rejection after spec changes.
- OCR accuracy on stylized italic digits and mixed-script names is unproven until Phase 0 benchmark. Fallbacks are designed, but thresholds and engines must be chosen from measured results, not assumed.
- Server resources: mitigations are pass minimization, crops before OCR, one worker/job at a time, queue checkpoints, and dedupe. Phase 0 must measure on a target-sized environment; dev-machine numbers do not count.
- Discord embed edit rate limits: debounce announcement edits and keep website/app as live detail source.

## 17. Definition of done for v1

- A player can submit a full screenshot via Discord or website and an app/exe user can submit an inbuilt-extracted screenshot; all produce the same stored schema.
- Cropped/blurry submissions are rejected with specific reasons; accepted submissions store original image, extraction, confidences, and provenance.
- A later screenshot updates the player's details through diff preview with correct static/progress precedence and no deletion of history.
- Weekly consensus locks on schedule/manual action and powers an identical guild overview in Discord, website, and app.
- An owner/admin of a guild can create dynamic reward items with `+ Add Reward` (name, quantity, criteria), preview eligible counts, publish, and manage claims entirely from website/app/Discord surfaces.
- Eligible players reserve per-item FCFS slots race-safely, see `Reserved - Slot #N` / waitlist state everywhere, and admins see exact got/did-not-get counters with full audit trail.
- Permission checks pass cross-guild tests; proof images and management actions are never exposed to unauthorized users.

## Appendix A - Benchmark fixture (PC sample ground truth)

Fixture image: full guild page, footer `Members 79/80`, `Apprentice 20/20`. Left table rows:

| Row | Name | Position | Level | Online | Last Week Activity | Hero Clears |
|---|---|---|---|---|---|---|
| 1 selected | Volt-Z | Army Breaker | 100 | Online | 6145 | 2 |
| 2 | Long CJK name | Apprentice | 100 | Online | 760 | 0 |
| 3 | Lunarcrescent | Members | 100 | Online | 3330 | 0 |
| 4 | MIRRAE | Members | 100 | Online | 1140 | 0 |
| 5 | LortKarbiter | Members | 100 | Online | 1280 | 0 |
| 6 | Mei + CJK character | Guild Steward | 100 | Online | 6445 | 2 |
| 7 | LaoWanwan | Apprentice | 100 | Online | 3800 | 0 |
| 8 | Edsell | Apprentice | 100 | Online | 0 | 0 |

Right card (selected row 1, Volt-Z): guild `Midnight Blades`, region `Southeast Asia`, language `English`, days joined `286d`, weekly activity (current) `4155`, weekly treasure tokens `2590`, total treasure tokens `130305`, weekly clears `2`, last week clears `3`, skyward bond blank, highest floor `19`.

Known error sources in this fixture to measure explicitly: mixed-script names in rows 2 and 6, diacritic name variants in other samples, floating overlay occlusion near row 3 left edge in one sample, dark selected row inversion, and italic digit reads.
