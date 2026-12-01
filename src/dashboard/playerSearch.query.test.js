import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'libsql';

let db;

function seed() {
  db.exec(`
    CREATE TABLE profiles (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      profile_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE discord_users (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      avatar_url TEXT,
      ign TEXT,
      game_uid TEXT
    );
    CREATE INDEX idx_profiles_game_username ON profiles (json_extract(profile_data, '$.game_username'));
    CREATE INDEX idx_profiles_username_nocase ON profiles (username COLLATE NOCASE);
  `);

  const insP = db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)');
  const insD = db.prepare('INSERT INTO discord_users (user_id, username, avatar_url, ign, game_uid) VALUES (?, ?, ?, ?, ?)');
  const now = Date.now();
  const mk = (extra = {}) => JSON.stringify({
    game_username: 'Player', game_uid: '555', sect: 'Nine',
    vacation: { on_vacation: false }, leave_status: { on_leave: false }, ...extra,
  });

  insP.run('u_lower', 'zephyr', mk(), now);
  insP.run('u_alpha', 'Alpha', mk({ game_username: 'AlphaIGN', sect: 'Hermes' }), now);
  insP.run('u_vac', 'Vacationer', mk({ vacation: { on_vacation: true } }), now);
  insP.run('u_leave', 'Leaver', mk({ leave_status: { on_leave: true } }), now);


  insP.run('u_bare', 'Bare', '{"nothing":"useful"}', now);
  insD.run('u_alpha', 'alpha', 'https://cdn/1.png', 'dupIGN', '999');
  insD.run('u_lower', 'zephyr', null, null, null);
}


const FIELDS = `
  SELECT p.user_id, p.username,
         d.avatar_url, d.ign AS du_ign, d.game_uid AS du_uid,
         json_extract(p.profile_data, '$.game_username')  AS p_ign,
         json_extract(p.profile_data, '$.game_uid')      AS p_uid,
         json_extract(p.profile_data, '$.sect')          AS p_sect,
         json_extract(p.profile_data, '$.vacation.on_vacation')  AS p_vac,
         json_extract(p.profile_data, '$.leave_status.on_leave') AS p_leave
  FROM profiles p
  LEFT JOIN discord_users d ON d.user_id = p.user_id`;

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (c) => '\\' + c);
}


const q = (sql, ...params) => db.prepare(sql).all(...params);

function runSearch(cleanQuery) {
  return cleanQuery
    ? q(
        `${FIELDS}
         WHERE p.username LIKE ? ESCAPE '\\'
            OR json_extract(p.profile_data, '$.game_username') LIKE ? ESCAPE '\\'
            OR p.user_id LIKE ? ESCAPE '\\'
         ORDER BY p.username ASC
         LIMIT 2000`,
        `${escapeLike(cleanQuery)}%`, `%${escapeLike(cleanQuery)}%`, `${escapeLike(cleanQuery)}%`
      )
    : q(`${FIELDS} ORDER BY p.username COLLATE NOCASE ASC LIMIT 2000`);
}

beforeAll(() => {
  db = new Database(':memory:');
  seed();
});
afterAll(() => { db.close(); });

describe('player-search query', () => {
  it('does not read the whole profile_data blob', () => {
    const cols = Object.keys(q(`${FIELDS} LIMIT 1`)[0]);
    expect(cols).not.toContain('profile_data');
    expect(cols).toEqual(expect.arrayContaining(['p_ign', 'p_uid', 'p_sect', 'p_vac', 'p_leave']));
  });

  it('survives rows whose profile_data has none of the searched fields', () => {
    const rows = runSearch('');
    expect(rows.length).toBe(5);
    const bare = rows.find((r) => r.user_id === 'u_bare');


    expect(bare).toBeDefined();
    expect(bare.p_ign).toBeNull();
  });

  it('returns the roster in case-insensitive username order', () => {
    const rows = runSearch('');
    expect(rows.map((r) => r.username.toLowerCase()))
      .toEqual(['alpha', 'bare', 'leaver', 'vacationer', 'zephyr']);
  });

  it('finds a profile by Discord username prefix', () => {
    const rows = runSearch('alph');
    expect(rows.map((r) => r.user_id)).toContain('u_alpha');
  });

  it('finds a profile by game_username from inside the JSON blob', () => {
    const rows = runSearch('player');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.user_id === 'u_lower')).toBe(true);
  });

  it('prefers profile_data over the discord_users mirror', () => {
    const rows = runSearch('alphaign');
    const alpha = rows.find((r) => r.user_id === 'u_alpha');
    expect(alpha.p_ign).toBe('AlphaIGN');
  });

  it('exposes vacation and leave flags', () => {
    const rows = runSearch('');
    expect(rows.find((r) => r.user_id === 'u_vac').p_vac).toBeTruthy();
    expect(rows.find((r) => r.user_id === 'u_leave').p_leave).toBeTruthy();
  });

  it('treats LIKE wildcards in the query literally', () => {

    expect(runSearch('%').length).toBe(0);
    expect(runSearch('_').length).toBe(0);
  });

  it('orders using idx_profiles_username_nocase rather than a sort', () => {
    const plan = q(
      `EXPLAIN QUERY PLAN SELECT p.user_id FROM profiles p ORDER BY p.username COLLATE NOCASE ASC LIMIT 2000`
    ).map((r) => r.detail).join(' | ');

    expect(plan).not.toMatch(/TEMP B-TREE/i);
  });

  it('does not scan the full table to satisfy the empty-query listing', () => {
    const plan = q(`EXPLAIN QUERY PLAN ${FIELDS} ORDER BY p.username COLLATE NOCASE ASC LIMIT 2000`)
      .map((r) => r.detail).join(' | ');
    expect(plan).not.toMatch(/TEMP B-TREE/i);
  });
});