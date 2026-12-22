// Pure weekly consensus computation from accepted report rows.
// Input items: {reportId, submittedBy, submittedAt, trustLevel,
//               verificationStatus, activityKind, row}
// Output rows shaped for rewardDb.saveWeeklyConsensusRows.

function modeOf(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let bestCount = -1;
  for (const [v, c] of counts) {
    if (c > bestCount) { best = v; bestCount = c; }
  }
  return { value: best, count: bestCount };
}

function resolveStaticNumeric(ballots, get) {
  // ballots: latest accepted item per distinct submitter.
  const values = ballots.map(get).filter((v) => v !== null && v !== undefined);
  if (!values.length) return { value: null, agree: 0, spread: 0, flagged: false };
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const maxCount = Math.max(...counts.values());
  const tiedValues = [...counts.entries()].filter(([, c]) => c === maxCount).map(([v]) => v);
  let value = tiedValues[0];
  if (tiedValues.length > 1) {
    // Tie between real reported values: take the latest ballot among tied
    // values (never invent a synthetic median nobody reported). The
    // disagreement stays flagged for admin review via consensus_flags.
    let latest = null;
    for (const b of ballots) {
      if (!tiedValues.includes(get(b))) continue;
      if (!latest || b.submittedAt > latest.submittedAt) latest = b;
    }
    if (latest) value = get(latest);
  }
  const spread = Math.max(...values) - Math.min(...values);
  const agree = values.filter((v) => v === value).length;
  return { value, agree, spread, flagged: spread > 0 && agree < values.length };
}

function resolveStaticString(ballots, get) {
  const values = ballots.map(get).filter((v) => v !== null && v !== undefined && v !== '');
  if (!values.length) return { value: null, agree: 0, flagged: false };
  const mode = modeOf(values);
  const top = [...new Set(values)].filter((v) => values.filter((x) => x === v).length === mode.count);
  // Tie: latest ballot wins.
  let value = mode.value;
  if (top.length > 1) {
    const latest = [...ballots].sort((a, b) => a.submittedAt - b.submittedAt).pop();
    const latestVal = get(latest);
    if (top.includes(latestVal)) value = latestVal;
  }
  return { value, agree: mode.count, flagged: top.length > 1 };
}

// Counters that only grow inside a game week and reset at its start (weekly
// activity, weekly tokens/clears, hero realm clears). The highest value read
// across all screenshots of the week wins: an older upload, or a Monday
// screenshot taken after the in-game reset, must not pull the week down.
// A latest read below the highest still flags review.
function resolveWeeklyMax(items, get) {
  const valued = items
    .map((it) => ({ at: it.submittedAt, value: get(it) }))
    .filter((x) => x.value !== null && x.value !== undefined && Number.isFinite(Number(x.value)))
    .sort((a, b) => a.at - b.at);
  if (!valued.length) return { value: null, agree: 0, flagged: false };
  const max = Math.max(...valued.map((v) => Number(v.value)));
  const latest = Number(valued[valued.length - 1].value);
  return { value: max, agree: valued.filter((v) => Number(v.value) === max).length, flagged: latest < max };
}

function resolveProgress(items, get) {
  // Latest accepted value wins; decrease vs earlier max flags review.
  const valued = items
    .map((it) => ({ at: it.submittedAt, value: get(it) }))
    .filter((x) => x.value !== null && x.value !== undefined)
    .sort((a, b) => a.at - b.at);
  if (!valued.length) return { value: null, flagged: false };
  const latest = valued[valued.length - 1].value;
  const maxBefore = Math.max(...valued.map((v) => v.value));
  return { value: latest, flagged: latest < maxBefore };
}

// Latest ballot per submitter (null submitter = its own ballot each time).
function ballotsPerSubmitter(items) {
  const bySubmitter = new Map();
  const anonymous = [];
  for (const it of items) {
    if (!it.submittedBy) { anonymous.push(it); continue; }
    const cur = bySubmitter.get(it.submittedBy);
    if (!cur || it.submittedAt > cur.submittedAt || (it.submittedAt === cur.submittedAt && String(it.reportId) > String(cur.reportId))) {
      bySubmitter.set(it.submittedBy, it);
    }
  }
  return [...bySubmitter.values(), ...anonymous];
}

const VERIFICATION_RANK = { verified: 4, partial: 3, unverifiable: 2, not_found: 1, mismatch: 0 };

export function computeWeeklyConsensus(items = []) {
  const byUser = new Map();
  for (const item of items || []) {
    const userId = item.row?.matched_user_id || item.row?.matchedUserId || null;
    if (!userId) continue;
    if (!byUser.has(userId)) byUser.set(userId, []);
    byUser.get(userId).push(item);
  }

  const out = [];
  for (const [userId, userItems] of byUser) {
    const flags = [];
    // Only server-read rows and the submitter's own row from a device-read
    // report count directly. Rows about other players read on someone's
    // device are kept as hints and flagged client_only_source.
    const directItems = userItems.filter((it) => it.trustLevel === 'server_extracted'
      || (it.submittedBy && String(it.submittedBy) === String(userId)));
    const hasDirect = directItems.length > 0;
    if (!hasDirect) flags.push('client_only_source');
    const workingItems = hasDirect ? directItems : userItems;
    const ballots = ballotsPerSubmitter(workingItems);
    // Trust priority: server-read pixels outrank own/client-reported values.
    // Client ballots only count for a field when no server ballot has it.
    const serverBallots = ballots.filter((b) => b.trustLevel === 'server_extracted');
    const staticBallots = serverBallots.length ? serverBallots : ballots;
    const pickPool = (items, get) => {
      if (!hasDirect) return items;
      const server = items.filter((it) => it.trustLevel === 'server_extracted' && get(it) !== null && get(it) !== undefined);
      if (server.length) return server;
      const own = items.filter((it) => it.trustLevel !== 'server_extracted' && get(it) !== null && get(it) !== undefined);
      return own.length ? own : items;
    };

    const lastWeek = resolveStaticNumeric(staticBallots, (b) => b.row.last_week_activity);
    const weeklyGet = (b) => b.row.weekly_activity_table;
    const weeklyTable = resolveWeeklyMax(pickPool(workingItems, weeklyGet), weeklyGet);
    if (lastWeek.flagged) flags.push('last_week_activity_disagreement');
    if (weeklyTable.flagged) flags.push('weekly_activity_decreased');
    const primary = (lastWeek.value !== null ? lastWeek : weeklyTable);
    const agreeing = primary.value !== null ? primary.agree : 0;

    const levelGet = (b) => b.row.level;
    const level = resolveProgress(pickPool(workingItems, levelGet), levelGet);
    if (level.flagged) flags.push('level_decreased');
    const heroGet = (b) => b.row.hero_realm_clears;
    const heroClears = resolveWeeklyMax(pickPool(workingItems, heroGet), heroGet);
    if (heroClears.flagged) flags.push('hero_clears_decreased');
    const position = resolveStaticString(staticBallots, (b) => b.row.position);
    if (position.flagged) flags.push('position_disagreement');
    const ign = resolveStaticString(staticBallots, (b) => b.row.matched_name || b.row.name_raw);
    const onlineGet = (b) => b.row.online_status;
    const online = resolveProgress(pickPool(workingItems, onlineGet), onlineGet);

    const cardItems = workingItems.filter((b) => b.row.card);
    let card = null;
    if (cardItems.length) {
      const cardBallotsAll = ballotsPerSubmitter(cardItems);
      const cardBallots = cardBallotsAll.some((b) => b.trustLevel === 'server_extracted')
        ? cardBallotsAll.filter((b) => b.trustLevel === 'server_extracted')
        : cardBallotsAll;
      const progressField = (get) => resolveProgress(pickPool(cardItems, get), get);
      const weeklyField = (get) => resolveWeeklyMax(pickPool(cardItems, get), get);
      const staticString = (get) => resolveStaticString(cardBallots, get);
      const staticNumeric = (get) => resolveStaticNumeric(cardBallots, get);
      const wkAct = weeklyField((b) => b.row.card.weekly_activity_current);
      const wkTok = weeklyField((b) => b.row.card.weekly_treasure_tokens);
      const totTok = progressField((b) => b.row.card.total_treasure_tokens);
      const wkClr = weeklyField((b) => b.row.card.weekly_clears);
      const hiFloor = progressField((b) => b.row.card.highest_floor);
      const days = progressField((b) => b.row.card.days_joined_days);
      const lastClr = staticNumeric((b) => b.row.card.last_week_clears);
      const region = staticString((b) => b.row.card.region);
      const language = staticString((b) => b.row.card.language);
      const skyward = staticString((b) => b.row.card.skyward_bond);
      const guildName = staticString((b) => b.row.card.guild_name);
      const avatarLevel = progressField((b) => b.row.card.avatar_level);
      if (wkAct.flagged) flags.push('card_weekly_activity_decreased');
      if (wkTok.flagged) flags.push('card_weekly_tokens_decreased');
      if (hiFloor.flagged) flags.push('card_floor_decreased');
      card = {
        guild_name: guildName.value,
        avatar_level: avatarLevel.value,
        region: region.value,
        language: language.value,
        days_joined_days: days.value,
        days_joined_raw: days.value !== null ? `${days.value}d` : null,
        weekly_activity_current: wkAct.value,
        weekly_treasure_tokens: wkTok.value,
        total_treasure_tokens: totTok.value,
        weekly_clears: wkClr.value,
        last_week_clears: lastClr.value,
        skyward_bond: skyward.value,
        highest_floor: hiFloor.value,
      };
      if (Object.values(card).every((v) => v === null)) card = null;
    }

    let verificationStatus = null;
    let bestRank = -1;
    const verificationItems = hasDirect ? directItems : userItems;
    for (const it of verificationItems) {
      const rank = VERIFICATION_RANK[it.verificationStatus] ?? 2;
      if (rank > bestRank) { bestRank = rank; verificationStatus = it.verificationStatus || 'unverifiable'; }
    }
    if (!verificationStatus) verificationStatus = 'unverifiable';

    out.push({
      user_id: userId,
      ign_registered: ign.value,
      position: position.value,
      level: level.value,
      online_status: online.value,
      last_week_activity: lastWeek.value,
      weekly_activity_table: weeklyTable.value,
      hero_realm_clears: heroClears.value,
      card,
      distinct_submitters: new Set(userItems.map((i) => i.submittedBy).filter(Boolean)).size,
      agreeing_reports: agreeing,
      source_report_ids: [...new Set(userItems.map((i) => i.reportId).filter(Boolean))],
      verification_status: verificationStatus,
      consensus_flags: [...new Set(flags)],
    });
  }

  // Rank by primary activity desc, ign asc tie-break for stable order.
  const primaryValue = (r) => r.last_week_activity ?? r.weekly_activity_table ?? 0;
  out.sort((a, b) => primaryValue(b) - primaryValue(a) || String(a.ign_registered || '').localeCompare(String(b.ign_registered || '')));
  out.forEach((r, i) => { r.activity_rank = i + 1; });
  return out;
}
