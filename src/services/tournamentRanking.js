/**
 * Canonical tournament ranking — the single tie-break chain.
 *
 * This module is the ONLY place the standings order is defined. It is imported
 * by the bot/server (Node ESM) and served to the dashboard as a module script
 * (see the /shared/tournamentRanking.js route), so the "official" ranking and
 * the ranking a viewer sees on the scoreboard can never drift apart.
 *
 * Chain, highest priority first:
 *   1. Locked final placement  (placement-decider / podium result, absolute)
 *   2. Grand Finals podium     (1st, 2nd, 3rd)
 *   3. Direct head-to-head
 *   4. Furthest round reached
 *   5. Total wins
 *   6. Fewest losses
 *   7. Strength of schedule (Buchholz — mean opponent win rate)
 *   8. Latest last-loss match number (eliminated later ranks higher)
 *
 * Placement (deadlock-resolution) matches never feed steps 3-8: they exist only
 * to order two already-tied competitors, so counting them would let a decider
 * loss cascade into the bracket-derived stats it was meant to break.
 */

export const BYE_MARKER = 'BYE';

export function isByeKey(key) {
  return String(key || '').toUpperCase().includes(BYE_MARKER);
}

/**
 * Normalizes a raw entry into the shape the comparator expects. Missing
 * numeric fields default to 0 rather than undefined — an undefined here
 * silently disables the tie-break step that reads it.
 */
export function makeEntry(key, label = '') {
  return {
    key: String(key),
    label: String(label || key),
    wins: 0,
    losses: 0,
    totalMatches: 0,
    furthestRound: 0,
    lastLossMatchNum: 0,
    h2h: {},
    opponentKeys: [],
    sos: 0,
    lockedPlacement: 0
  };
}

/**
 * Fills in `sos` for every entry: the mean win rate of the opponents actually
 * faced. Opponents with no completed matches contribute 0.
 */
export function computeSos(entriesByKey) {
  for (const entry of Object.values(entriesByKey)) {
    const opps = entry.opponentKeys || [];
    if (opps.length === 0) { entry.sos = 0; continue; }
    let sum = 0;
    for (const oppKey of opps) {
      const opp = entriesByKey[oppKey];
      if (opp && opp.totalMatches > 0) sum += opp.wins / opp.totalMatches;
    }
    entry.sos = sum / opps.length;
  }
  return entriesByKey;
}

/**
 * Loose podium-name match. The server stores full compound keys in the podium
 * while a host editing the podium by hand may store a bare IGN, so both an
 * exact key hit and a label containment hit count.
 */
export function matchesPodiumName(entry, podiumName) {
  if (!entry || !podiumName) return false;
  const name = String(podiumName).trim().toLowerCase();
  if (!name) return false;
  if (String(entry.key).toLowerCase() === name) return true;
  const label = String(entry.label || '').toLowerCase();
  if (!label) return false;
  return label === name || label.includes(name) || name.includes(label);
}

/**
 * Builds { position: name } from a podium object keyed "1st"/"2nd"/"3rd".
 */
export function podiumPositions(podium) {
  const out = {};
  for (const [rankKey, name] of Object.entries(podium || {})) {
    const pos = parseInt(rankKey, 10);
    if (pos > 0 && name) out[pos] = String(name);
  }
  return out;
}

/**
 * A locked placement only counts while the podium still confirms it. A
 * participant row can carry a stale final_placement from a cleared placement
 * phase (e.g. after a bracket restart); honouring that would let a dead value
 * override live bracket results.
 */
export function effectivePlacement(entry, positions) {
  const fp = entry?.lockedPlacement || 0;
  if (!fp) return 0;
  const name = positions ? positions[fp] : null;
  if (!name) return 0;
  return matchesPodiumName(entry, name) ? fp : 0;
}

/**
 * The comparator. `ctx` carries the podium context: { positions, podium }.
 * Use via rankEntries() unless you need to sort a subset in place.
 */
export function compareEntries(a, b, ctx = {}) {
  const positions = ctx.positions || {};
  const podium = ctx.podium || {};

  const pa = effectivePlacement(a, positions);
  const pb = effectivePlacement(b, positions);
  // Honoured between two placed competitors only — a placed player must never
  // leapfrog an unplaced one whose bracket run was stronger.
  if (pa && pb && pa !== pb) return pa - pb;

  for (const rankKey of ['1st', '2nd', '3rd']) {
    const name = podium[rankKey];
    if (!name) continue;
    const aIs = matchesPodiumName(a, name);
    const bIs = matchesPodiumName(b, name);
    if (aIs && !bIs) return -1;
    if (bIs && !aIs) return 1;
  }

  const h2h = a.h2h ? a.h2h[b.key] : undefined;
  if (h2h === 1) return -1;
  if (h2h === -1) return 1;

  if (b.furthestRound !== a.furthestRound) return b.furthestRound - a.furthestRound;
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (a.losses !== b.losses) return a.losses - b.losses;
  if (Math.abs((b.sos || 0) - (a.sos || 0)) > 1e-9) return (b.sos || 0) - (a.sos || 0);
  return (b.lastLossMatchNum || 0) - (a.lastLossMatchNum || 0);
}

/**
 * Ranks entries strongest-first. Returns a new array; input order is not
 * relied upon, so the result is stable across processes.
 * @param {Array} entries
 * @param {{podium?: object}} [opts]
 */
export function rankEntries(entries, opts = {}) {
  const podium = opts.podium || {};
  const ctx = { podium, positions: podiumPositions(podium) };
  return [...(entries || [])].sort((a, b) => compareEntries(a, b, ctx));
}

/**
 * Accumulates bracket stats into ranking entries from a match list.
 *
 * Key resolution differs between consumers (the server holds raw compound
 * keys; the dashboard merges them against the participant list and the
 * discord_users cache), so the caller supplies `resolve`, which maps a raw
 * player id to `{ key, label }` or null to skip (BYE, unknown). Everything
 * downstream of that — what counts as a win, which matches are excluded, how
 * h2h and last-loss are recorded — lives here so it cannot drift.
 *
 * @param {Array} matches
 * @param {(rawKey:any, match:object, slot:number) => ({key:string,label?:string}|null)} resolve
 * @param {{isWinner?: (entryKey:string, match:object) => boolean}} [opts]
 * @returns {Object<string, object>} entries keyed by resolved key
 */
export function accumulateEntries(matches, resolve, opts = {}) {
  const entries = {};
  const isWinner = opts.isWinner || ((entryKey, match) => String(match.winner_id) === entryKey);

  const get = (rawKey, match, slot) => {
    if (rawKey === null || rawKey === undefined) return null;
    const resolved = resolve(rawKey, match, slot);
    if (!resolved || !resolved.key || isByeKey(resolved.key)) return null;
    if (!entries[resolved.key]) entries[resolved.key] = makeEntry(resolved.key, resolved.label);
    else if (resolved.label && resolved.label.length > entries[resolved.key].label.length) {
      entries[resolved.key].label = resolved.label;
    }
    return entries[resolved.key];
  };

  for (const m of matches || []) {
    // Placement deciders order two already-tied competitors; they must never
    // feed the bracket-derived stats they exist to break.
    if (m.is_placement_match === 1 || m.isPlacement) continue;

    const raw = m.player_ids || m.players || [];
    const participants = raw.map((rk, i) => get(rk, m, i)).filter(Boolean);
    const round = m.round || 1;
    const matchNum = m.match_number || 0;

    for (const e of participants) {
      if (e.furthestRound < round) e.furthestRound = round;
    }

    // A BYE advance is not a played match: it inflates neither wins nor SOS.
    if ((raw || []).some(isByeKey)) continue;

    // A cancelled match (no-contest) costs everyone in it a life, matching the
    // elimination engine, but has no winner and so records no h2h.
    if (m.status === 'cancelled') {
      for (const e of participants) {
        e.totalMatches += 1;
        e.losses += 1;
        if (matchNum > e.lastLossMatchNum) e.lastLossMatchNum = matchNum;
      }
      continue;
    }

    if (m.status !== 'completed' || !m.winner_id) continue;

    for (const e of participants) {
      const won = isWinner(e.key, m);
      e.totalMatches += 1;
      if (won) e.wins += 1;
      else {
        e.losses += 1;
        if (matchNum > e.lastLossMatchNum) e.lastLossMatchNum = matchNum;
      }
      for (const other of participants) {
        if (other === e) continue;
        e.opponentKeys.push(other.key);
        // In a 3-way FFA both losers lost to the winner, not to each other —
        // recording h2h between them would invent a result the match never
        // produced. Only a decisive pair (one won, one lost) sets h2h.
        if (won !== isWinner(other.key, m)) e.h2h[other.key] = won ? 1 : -1;
      }
    }
  }

  return computeSos(entries);
}

// Expose to the dashboard, which loads this same file as a module script.
if (typeof globalThis !== 'undefined') {
  globalThis.TournamentRanking = {
    makeEntry, computeSos, accumulateEntries, compareEntries, rankEntries,
    matchesPodiumName, podiumPositions, effectivePlacement, isByeKey
  };
}
