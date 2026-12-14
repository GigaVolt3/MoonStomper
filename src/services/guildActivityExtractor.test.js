import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import {
  parseTableWords,
  parseCardWords,
  detectActivityKind,
  parseFooterCounts,
  matchRegisteredName,
  detectRegistryLanguages,
  extractUidFromText,
  uidsEquivalent,
  findIgnInRows,
  verifySubmitterIdentity,
  stitchCardIntoRows,
  chooseSelectedIndex,
  parseIntegerToken,
  analyzeImageIntegrity,
  parsePngTextKeywords,
  cropFragment,
  getRowBands,
  extractGuildScreenshot,
  buildPassSpec,
  sanitizeOcrTranscript,
} from './guildActivityExtractor.js';

const W = 1920;
const H = 1080;
const bands = getRowBands(W, H);
const rowY = (i) => bands[i].top + Math.round(bands[i].height * 0.35);

function w(text, x, y, conf = 92) {
  return { text, x0: x, y0: y - 12, x1: x + Math.max(18, text.length * 13), y1: y + 12, confidence: conf };
}

//_words for one table row in the new sample (Weekly Activity header variant).
function rowWords(rowIdx, { name, badge, level = '100', status = 'Online', statusExtra = null, activity, clears }) {
  const y = rowY(rowIdx);
  const out = [];
  out.push(w(name, 218, y));
  badge.split(' ').forEach((b, i) => out.push(w(b, 368 + i * 62, y)));
  out.push(w(level, 548, y));
  out.push(w(status, 642, y));
  let x = 690;
  if (statusExtra) { out.push(w(statusExtra, x, y)); x += 52; }
  out.push(w(activity, 812, y));
  out.push(w(clears, 1012, y));
  return out;
}

describe('parseTableWords (new sample layout)', () => {
  it('parses all rows including level 89 and mixed-script names', () => {
    const words = [
      ...rowWords(0, { name: 'Volt-Z', badge: 'Army Breaker', activity: '4155', clears: '2' }),
      ...rowWords(1, { name: '澹台炏唐倫辭', badge: 'Apprentice', activity: '760', clears: '0' }),
      ...rowWords(3, { name: 'Mei零', badge: 'Guild Steward', activity: '4705', clears: '2' }),
      ...rowWords(4, { name: 'NoooFace', badge: 'Apprentice', level: '89', activity: '850', clears: '0' }),
      ...rowWords(6, { name: 'XiaoMing', badge: 'Members', status: 'Offline', statusExtra: '5h', activity: '1520', clears: '0' }),
    ];
    const rows = parseTableWords(words, { width: W, height: H });
    expect(rows[0]).toMatchObject({
      name_raw: 'Volt-Z', position: 'Army Breaker', level: 100,
      online_status: 'Online', activity_value: 4155, hero_realm_clears: 2,
    });
    expect(rows[1].name_raw).toBe('澹台炏唐倫辭');
    expect(rows[1].activity_value).toBe(760);
    expect(rows[3].name_raw).toBe('Mei零');
    expect(rows[3].position).toBe('Guild Steward');
    expect(rows[3].activity_value).toBe(4705);
    expect(rows[4].level).toBe(89);
    expect(rows[6].online_status).toBe('Offline');
    expect(rows[6].online_raw).toBe('Offline 5h');
    expect(rows[6].activity_value).toBe(1520);
  });

  it('flags missing numerics instead of guessing', () => {
    const rows = parseTableWords([w('Solo', 218, rowY(2))], { width: W, height: H });
    expect(rows[2].flags).toContain('activity_missing');
    expect(rows[2].flags).toContain('level_missing');
  });
});

describe('header kind + footer', () => {
  it('distinguishes Weekly Activity from Last Week Activity', () => {
    expect(detectActivityKind('Member Name Positions Level Online Status Weekly Activity Weekly Heros Realm Clears'))
      .toBe('weekly_current');
    expect(detectActivityKind("Member Name Positions Level Online Status Last Week's Activity Weekly Heros Realm Clears"))
      .toBe('last_week');
  });

  it('parses footer counts', () => {
    expect(parseFooterCounts('Members79/80 Apprentice20/20')).toMatchObject({
      members: '79/80', membersCurrent: 79, membersTotal: 80, apprentice: '20/20',
      apprenticeCurrent: 20, apprenticeTotal: 20,
    });
  });
});

describe('parseCardWords', () => {
  it('extracts every right-card field and keeps Skyward Bond blank as null', () => {
    const words = [
      w('Volt-Z', 1422, 255), w('Army', 1670, 255), w('Breaker', 1752, 255),
      w('100', 1378, 288), w('Midnight', 1422, 288), w('Blades', 1520, 288),
      w('Personal', 1312, 365), w('Info', 1410, 365),
      w('Region', 1312, 420), w('Southeast', 1635, 420), w('Asia', 1755, 420),
      w('Language', 1312, 468), w('English', 1700, 468),
      w('Days', 1312, 515), w('Joined', 1382, 515), w('286d', 1725, 515),
      w('Weekly', 1312, 560), w('Activity', 1408, 560), w('4155', 1718, 560),
      w('Weekly', 1312, 605), w('Treasure', 1410, 605), w('Tokens', 1512, 605), w('2590', 1718, 605),
      w('Total', 1312, 650), w('Treasure', 1392, 650), w('Tokens', 1490, 650), w('130305', 1685, 650),
      w('Guild', 1312, 715), w("Hero's", 1388, 715), w('Realm', 1472, 715),
      w('Weekly', 1312, 760), w('Clears', 1408, 760), w('2', 1768, 760),
      w('Last', 1312, 805), w("Week's", 1372, 805), w('Clears', 1468, 805), w('3', 1768, 805),
      w('Skyward', 1312, 855), w('Bond', 1405, 855),
      w('Highest', 1312, 900), w('Floor', 1412, 900), w('19', 1762, 900),
    ];
    const card = parseCardWords(words, { width: W, height: H });
    expect(card).toMatchObject({
      name: 'Volt-Z',
      guild_name: 'Midnight Blades',
      position: 'Army Breaker',
      avatar_level: 100,
      region: 'Southeast Asia',
      language: 'English',
      days_joined_days: 286,
      weekly_activity_current: 4155,
      weekly_treasure_tokens: 2590,
      total_treasure_tokens: 130305,
      weekly_clears: 2,
      last_week_clears: 3,
      skyward_bond: null,
      highest_floor: 19,
    });
    expect(card.missing_fields).not.toContain('skyward_bond');
  });
});

describe('registry matching', () => {
  const registry = [
    { userId: '1', name: 'Volt-Z' },
    { userId: '2', name: 'Mei零' },
    { userId: '3', name: 'Vëspër' },
    { userId: '4', name: 'Lunarcrescent' },
    { userId: '5', name: '澹台炏唐倫辭' },
    { userId: '6', name: '눈꽃전사' },
  ];

  it('exact, diacritic-folded, hyphen-variant and fuzzy matches', () => {
    expect(matchRegisteredName('Volt-Z', registry).matchedUserId).toBe('1');
    expect(matchRegisteredName('Mei零', registry).matchedUserId).toBe('2');
    expect(matchRegisteredName('Vesper', registry).matchedUserId).toBe('3');
    expect(matchRegisteredName('VoltZ', registry).matchedUserId).toBe('1');
    expect(matchRegisteredName('Lunarcrescen', registry).matched).not.toBeNull();
    expect(matchRegisteredName('TotallyUnknown', registry).matched).toBeNull();
    expect(matchRegisteredName('TotallyUnknown', registry).suggestionScore).toBeLessThan(0.86);
  });

  it('preserves CJK/Hangul characters: pure CJK exact, different CJK char does not false-match', () => {
    expect(matchRegisteredName('澹台炏唐倫辭', registry).matchedUserId).toBe('5');
    expect(matchRegisteredName('Mei王', registry).matched).toBeNull();
    expect(matchRegisteredName('눈꽃전사', registry).matchedUserId).toBe('6');
  });

  it('detects fallback workers only for scripts present in registry', () => {
    expect(detectRegistryLanguages(registry)).toEqual(
      expect.arrayContaining(['chi_tra', 'chi_sim', 'kor']),
    );
    expect(detectRegistryLanguages(registry)).not.toContain('ara');
    expect(detectRegistryLanguages(['Volt-Z', 'Mei'])).toEqual([]);
    expect(detectRegistryLanguages([])).toEqual(['chi_tra', 'chi_sim', 'jpn', 'kor']);
  });
});

describe('stitch + selected row', () => {
  it('attaches card only when name and position agree', () => {
    const rows = [
      { name_raw: 'Volt-Z', position: 'Army Breaker', level: 100, is_selected: false, card: null },
      { name_raw: 'Mei零', position: 'Guild Steward', level: 100, is_selected: false, card: null },
    ];
    const card = { name: 'Volt-Z', position: 'Army Breaker', avatar_level: 100 };
    const ok = stitchCardIntoRows(rows, card, 0);
    expect(ok.rows[0].card).toEqual(card);
    expect(ok.rows[0].is_selected).toBe(true);

    const bad = stitchCardIntoRows(rows, { name: 'Mei零', position: 'Army Breaker', avatar_level: 100 }, 0);
    expect(bad.rows[0].card).toBeNull();
    expect(bad.flags.join(' ')).toContain('card_link_mismatch');
  });

  it('cross-checks card weekly activity and clears against the table row', () => {
    const rows = [{
      name_raw: 'Volt-Z', position: 'Army Breaker', level: 100,
      activity_value: 4155, hero_realm_clears: 2, is_selected: false, card: null,
    }];
    const card = {
      name: 'Volt-Z', position: 'Army Breaker', avatar_level: 100,
      weekly_activity_current: 4155, weekly_clears: 2,
    };
    const ok = stitchCardIntoRows(rows, card, 0, { activityKind: 'weekly_current' });
    expect(ok.flags).toEqual([]);
    const bad = stitchCardIntoRows(
      rows,
      { ...card, weekly_activity_current: 9999, weekly_clears: 5 },
      0,
      { activityKind: 'weekly_current' },
    );
    expect(bad.flags).toContain('card_activity_mismatch');
    expect(bad.flags).toContain('card_clears_mismatch');
    // Last-week header variant: card weekly activity is a different week, no comparison.
    const lastWeek = stitchCardIntoRows(rows, { ...card, weekly_activity_current: 9999 }, 0, { activityKind: 'last_week' });
    expect(lastWeek.flags).not.toContain('card_activity_mismatch');
  });

  it('chooses the dark row only when clearly darker', () => {
    expect(chooseSelectedIndex([45, 235, 238, 240, 236])).toBe(0);
    expect(chooseSelectedIndex([230, 235, 238, 240])).toBeNull();
  });
});

describe('numeric token normalization', () => {
  it('repairs common OCR digit confusions and rejects words', () => {
    expect(parseIntegerToken('61O5')).toBe(6105);
    expect(parseIntegerToken('l30305')).toBe(130305);
    expect(parseIntegerToken('Online')).toBeNull();
    expect(parseIntegerToken('136305')).toBe(136305);
  });
});

describe('submitter identity verification (IGN input + screenshot UID)', () => {
  const rows = [
    { name_raw: 'Volt-Z', is_selected: true },
    { name_raw: 'Mei零', is_selected: false },
    { name_raw: 'Vëspër', is_selected: false },
    { name_raw: 'Lunarcrescent', is_selected: false },
  ];
  const registry = [
    { userId: '111', name: 'Volt-Z', uid: '0019608928' },
    { userId: '222', name: 'Mei零', uid: '0022222222' },
  ];

  it('extracts UID from ID text preserving leading zeros', () => {
    expect(extractUidFromText('ID:0019608928')).toBe('0019608928');
    expect(extractUidFromText('no uid here')).toBeNull();
  });

  it('finds claimed IGN by exact/loose, diacritic fold, substring and fuzzy', () => {
    expect(findIgnInRows('volt z', rows)).toMatchObject({ found: true, rowIndex: 0, method: 'exact' });
    expect(findIgnInRows('Vesper', rows)).toMatchObject({ found: true, rowIndex: 2 });
    expect(findIgnInRows('Mei零', rows)).toMatchObject({ found: true, rowIndex: 1 });
    expect(findIgnInRows('Lunarcrescnt', rows)).toMatchObject({ found: true, rowIndex: 3, method: 'fuzzy' });
    expect(findIgnInRows('NobodyHere', rows).found).toBe(false);
  });

  it('treats a dropped leading zero in the UID read as the same player', () => {
    expect(uidsEquivalent('9019608928', '0019608928')).toBe(false);
    expect(uidsEquivalent('019608928', '0019608928')).toBe(true);
    expect(uidsEquivalent('19608928', '0019608928')).toBe(true);
    expect(uidsEquivalent('0019608929', '0019608928')).toBe(false);

    const v = verifySubmitterIdentity({
      claimedIgn: 'Volt-Z', claimedUid: '0019608928', rows, extractedUid: '019608928', registry, submittedBy: '111',
    });
    expect(v.uid_matches_claimed).toBe(true);
    expect(v.status).toBe('verified');
  });

  it('still rejects a genuinely different UID read', () => {
    const v = verifySubmitterIdentity({
      claimedIgn: 'Volt-Z', claimedUid: '0019608928', rows, extractedUid: '9019608928', registry, submittedBy: '111',
    });
    expect(v.uid_matches_claimed).toBe(false);
    expect(v.status).toBe('mismatch');
  });

  it('verified: claimed IGN in rows + extracted UID matches registered UID', () => {
    const v = verifySubmitterIdentity({
      claimedIgn: 'Volt-Z', rows, extractedUid: '0019608928', registry, submittedBy: '111',
    });
    expect(v.status).toBe('verified');
    expect(v.uid_matches_registered).toBe(true);
    expect(v.ign_row_index).toBe(0);
    expect(v.ign_is_selected_row).toBe(true);
  });

  it('mismatch: screenshot owner UID is someone else (impersonation catch)', () => {
    const v = verifySubmitterIdentity({
      claimedIgn: 'Mei零', rows, extractedUid: '0019608928', registry, submittedBy: '222',
    });
    expect(v.status).toBe('mismatch');
    expect(v.reasons).toContain('uid_mismatch_screenshot_owner');
  });

  it('not_found when claimed IGN absent from screenshot', () => {
    const v = verifySubmitterIdentity({ claimedIgn: 'Ghost', rows, extractedUid: '0019608928', registry });
    expect(v.status).toBe('not_found');
  });

  it('unverifiable without claimed IGN input; partial with IGN only; verified via claimed UID', () => {
    expect(verifySubmitterIdentity({ rows, extractedUid: '0019608928', registry }).status).toBe('unverifiable');
    const partial = verifySubmitterIdentity({ claimedIgn: 'Volt-Z', rows, extractedUid: null, registry: [] });
    expect(partial.status).toBe('partial');
    expect(partial.reasons).toContain('uid_not_readable_in_screenshot');
    const byClaimedUid = verifySubmitterIdentity({
      claimedIgn: 'Volt-Z', claimedUid: '0019608928', rows, extractedUid: '0019608928', registry: [],
    });
    expect(byClaimedUid.status).toBe('verified');
    expect(byClaimedUid.uid_matches_claimed).toBe(true);
  });
});

describe('forgery signals', () => {
  it('flags activity token placed outside its template column', () => {
    const y = rowY(0);
    const words = [
      w('Volt-Z', 218, y), w('Army', 368, y), w('Breaker', 430, y),
      w('100', 548, y), w('Online', 642, y),
      w('4155', 1100, y), // far right of the activity column zone
      w('2', 1012, y),
    ];
    const rows = parseTableWords(words, { width: W, height: H });
    // Anchor parsing reads the shifted token as activity; alignment flag fires.
    expect(rows[0].flags).toContain('activity_position_suspicious');
  });

  it('detects editor signatures and PNG text chunks, clean PNG is clean', async () => {
    const clean = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 240, g: 240, b: 240 } },
    }).png().toBuffer();
    const cleanInfo = await analyzeImageIntegrity(clean);
    expect(cleanInfo.format).toBe('png');
    expect(cleanInfo.editor_signatures).toEqual([]);
    expect(cleanInfo.jpeg_ela_mean_abs_diff).toBeNull();

    const chunkData = Buffer.from('Software\0Adobe Photoshop 2024');
    const chunk = Buffer.alloc(12 + chunkData.length);
    chunk.writeUInt32BE(chunkData.length, 0);
    chunk.write('tEXt', 4, 'ascii');
    chunkData.copy(chunk, 8);
    // Insert before the trailing IEND chunk (12 bytes) like a real editor save.
    const forged = Buffer.concat([clean.subarray(0, clean.length - 12), chunk, clean.subarray(clean.length - 12)]);
    expect(parsePngTextKeywords(forged)).toContain('Software');
    const forgedInfo = await analyzeImageIntegrity(forged);
    expect(forgedInfo.editor_signatures).toContain('photoshop');
  });
});

describe('cropFragment', () => {
  it('upscales, pads and returns PNG', async () => {
    const src = await sharp({
      create: { width: 320, height: 180, channels: 3, background: { r: 245, g: 245, b: 245 } },
    }).png().toBuffer();
    const { buffer, meta } = await cropFragment(
      src,
      { left: 10, top: 10, width: 50, height: 30 },
      { imageSize: { width: 320, height: 180 }, scale: 2 },
    );
    expect(meta.scale).toBe(2);
    const outMeta = await sharp(buffer).metadata();
    expect(outMeta.format).toBe('png');
    expect(outMeta.width).toBe(50 * 2 + 40);
    expect(outMeta.height).toBe(30 * 2 + 40);
  });
});

describe('real-screenshot regressions (16:10 PC sample)', () => {
  it('detects the two-line "Weekly / Activity" header after row-wise OCR splits it', async () => {
    const { detectActivityKind } = await import('./guildActivityExtractor.js');
    expect(detectActivityKind("Weekly Hero's\nMember Name Positions Level Online Status\nActivity Realm Clears")).toBe('weekly_current');
    expect(detectActivityKind("Last Week's\nMember Name Level\nActivity Realm Clears")).toBe('last_week');
    expect(detectActivityKind('Member Name Positions')).toBe('unknown');
  });

  it('tolerates a clipped three-line "Last / Week\'s / Activity" header read', async () => {
    const { detectActivityKind, isGuildMembersHeader } = await import('./guildActivityExtractor.js');
    // Real Tesseract read of a valid last-week screenshot that used to be rejected.
    const clipped = "ast Weekly Hero's\nMember Name Positions Level Online Status = ~~ Week's = =\nAchissity Realm Clears";
    expect(detectActivityKind(clipped)).toBe('last_week');
    expect(isGuildMembersHeader(clipped)).toBe(true);
    // Current-week tab with a mangled "Activity" stays current-week.
    expect(detectActivityKind("Weekly Hero's\nMember Name Positions Level Online Status Weekly\nActivlty Realm Clears")).toBe('weekly_current');
    // Mangled "Member Name" still passes when other column titles are readable.
    expect(isGuildMembersHeader('Membcr Nane Positions Level Onlne Status')).toBe(true);
    expect(isGuildMembersHeader('Region Language Days Joined')).toBe(false);
  });

  it('detectActivityKind does not treat Activity + Realm Clears without Weekly as weekly_current and prioritizes Last before Week', async () => {
    const { detectActivityKind, isClearCurrentWeekHeader } = await import('./guildActivityExtractor.js');
    expect(detectActivityKind('Member Name Positions Level Online Status Activity Realm Clears')).toBe('unknown');
    expect(detectActivityKind("IE Last io Week! ero's Member Name Positions Level Online Status Activity Realm Clears")).toBe('last_week');
    expect(isClearCurrentWeekHeader("Member Name Positions Level Online Status Weekly Hero's Activity Realm Clears")).toBe(false);
    expect(isClearCurrentWeekHeader("Member Name Positions Level Online Status Weekly Activity Weekly Hero's Realm Clears")).toBe(true);
  });

  it('replay disambiguates ambiguous header via isolated activity_header cell on Monday', async () => {
    const { extractGuildScreenshot } = await import('./guildActivityExtractor.js');
    const W = 1024;
    const H = 640;
    const transcript = {};
    let sawIsolatedCell = false;
    let sawTablePass = false;
    const headerPayload = {
      text: "Member Name Positions Level Online Status Weekly Hero's Activity Realm Clears",
      words: [
        { text: 'Member', confidence: 95, x0: 10, y0: 5, x1: 60, y1: 20 },
        { text: 'Online', confidence: 95, x0: 200, y0: 5, x1: 250, y1: 20 },
        { text: 'Activity', confidence: 95, x0: 320, y0: 5, x1: 370, y1: 20 },
        { text: 'Realm', confidence: 95, x0: 400, y0: 5, x1: 440, y1: 20 },
        { text: 'Clears', confidence: 95, x0: 450, y0: 5, x1: 495, y1: 20 },
      ],
    };
    for (let round = 0; round < 5; round++) {
      const res = await extractGuildScreenshot(null, {
        imageSize: { width: W, height: H },
        ocrTranscript: transcript,
        rejectLastWeek: false,
        rejectCurrentWeek: true,
      });
      if (res.status !== 'need_more_ocr') {
        throw new Error(`Unexpected terminal status ${res.status}: ${JSON.stringify(res.reasons)}`);
      }
      const names = res.needs.map((n) => n.name);
      if (names.includes('activity_header_ink') && names.includes('activity_header_none')) {
        sawIsolatedCell = true;
      }
      if (names.includes('table')) {
        sawTablePass = true;
        break;
      }
      for (const need of res.needs) {
        if (need.name === 'header') {
          transcript[need.key] = headerPayload;
        } else if (need.name === 'activity_header_ink') {
          transcript[need.key] = { text: "Last Week's\nActivity", words: [] };
        } else {
          transcript[need.key] = { text: '', words: [] };
        }
      }
    }
    expect(sawIsolatedCell).toBe(true);
    expect(sawTablePass).toBe(true);
  });

  it('otsuThreshold separates dark ink from a light background', async () => {
    const { otsuThreshold } = await import('./guildActivityExtractor.js');
    const data = Buffer.alloc(1000, 220);
    data.fill(30, 0, 200);
    const t = otsuThreshold(data);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(220);
  });
});

describe('layout-adaptive helpers', () => {
  it('refineRowBands re-centres drifted template bands from OCR word positions', async () => {
    const { refineRowBands, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    const W = 1917;
    const H = 1198;
    const pitch = 97.4;
    const words = [];
    for (let i = 0; i < 8; i++) {
      const cy = 270 + i * pitch;
      words.push({ text: '100', x0: 0.28 * W, x1: 0.31 * W, y0: cy - 10, y1: cy + 10 });
      words.push({ text: 'Online', x0: 0.335 * W, x1: 0.38 * W, y0: cy - 10, y1: cy + 10 });
    }
    const bands = refineRowBands(words, W, H, T);
    expect(bands).toHaveLength(8);
    expect(Math.abs(bands[7].center - (270 + 7 * pitch))).toBeLessThan(3);
    expect(bands[3].bottom).toBeGreaterThan(bands[3].top);
  });

  it('relaxed name matching accepts one clearly-best CJK candidate but never a vague one', async () => {
    const { matchRegisteredName } = await import('./guildActivityExtractor.js');
    const registry = ['Mei零', '羽風薰', 'XiaoMing'].map((n, i) => ({ userId: `u${i}`, name: n }));
    expect(matchRegisteredName('Mei妥', registry).matched).toBeNull();
    const relaxed = matchRegisteredName('Mei妥', registry, { relaxed: true });
    expect(relaxed.matchedUserId).toBe('u0');
    expect(relaxed.lowConfidence).toBe(true);
    expect(matchRegisteredName('員馬織', registry, { relaxed: true }).matched).toBeNull();
  });

  it('relaxed matching never turns Latin OCR noise into a registered name', async () => {
    const { matchRegisteredName } = await import('./guildActivityExtractor.js');
    const registry = [{ userId: 'u1', name: 'Volt-Z' }, { userId: 'u2', name: 'Mei零' }];
    expect(matchRegisteredName('vote', registry, { relaxed: true }).matched).toBeNull();
    expect(matchRegisteredName('me', registry, { relaxed: true }).matched).toBeNull();
    // A one-glyph OCR slip on a real Latin name still resolves.
    const slip = matchRegisteredName('Veyrithie', [{ userId: 'u3', name: 'Veyrithe' }], { relaxed: true });
    expect(slip.matchedUserId).toBe('u3');
  });
});

describe('identity verification with unique IGNs', () => {
  it('accepts a row the registry resolved to the submitter even when the glyph read is poor', async () => {
    const { verifySubmitterIdentity } = await import('./guildActivityExtractor.js');
    const registry = [{ userId: 'u1', name: 'Mei零', uid: '0019608928' }, { userId: 'u2', name: 'XiaoMing', uid: '1111111111' }];
    const rows = [
      { name_raw: 'Mei 夫', matched_user_id: 'u1', is_selected: true },
      { name_raw: 'XiaoMing', matched_user_id: 'u2' },
    ];
    const v = verifySubmitterIdentity({ claimedIgn: 'Mei零', claimedUid: '0019608928', rows, extractedUid: '0019608928', registry, submittedBy: 'u1' });
    expect(v.ign_found_in_screenshot).toBe(true);
    expect(v.ign_match_method).toBe('registry_unique');
    expect(v.status).toBe('verified');
    // Someone else's screenshot cannot claim this IGN.
    const other = verifySubmitterIdentity({ claimedIgn: 'Mei零', claimedUid: '0019608928', rows, extractedUid: '0019608928', registry, submittedBy: 'u2' });
    expect(other.status).not.toBe('verified');
  });
});

describe('browser OCR replay mode', () => {
  it('asks the browser for the header first, with a stable pass key', async () => {
    const r = await extractGuildScreenshot(null, { ocrTranscript: {}, imageSize: { width: 1917, height: 1198 }, imageSha256: 'x', memoryGate: false });
    expect(r.status).toBe('need_more_ocr');
    expect(r.needs.map((n) => n.name).sort()).toEqual(['calib_bottom', 'calib_top', 'header']);
    const h = r.needs.find((n) => n.name === 'header');
    expect(h.lang).toBe('eng');
    const again = buildPassSpec(h.rect, h.crop, h.ocr, 'eng');
    expect(again.key).toBe(h.key);
  });

  it('rejects a last-week tab before asking for more passes', async () => {
    const first = await extractGuildScreenshot(null, { ocrTranscript: {}, imageSize: { width: 1917, height: 1198 }, memoryGate: false });
    const key = first.needs.find((n) => n.name === 'header').key;
    const header = { text: "Member Name Positions Level Online Status Last Week's Activity Weekly Hero's Realm Clears", words: [] };
    const r = await extractGuildScreenshot(null, { ocrTranscript: { [key]: header }, imageSize: { width: 1917, height: 1198 }, rejectLastWeek: true, memoryGate: false });
    expect(r.status).toBe('rejected');
    expect(r.reasons).toContain('wrong_week_tab');
  });

  it('requests all fixed passes together once the header is a current-week tab', async () => {
    const first = await extractGuildScreenshot(null, { ocrTranscript: {}, imageSize: { width: 1917, height: 1198 }, memoryGate: false });
    const key = first.needs.find((n) => n.name === 'header').key;
    const header = { text: 'Member Name Positions Level Online Status Weekly Activity Weekly Hero\'s Realm Clears', words: [] };
    const blank = { text: '', words: [] };
    const tr = { [key]: header };
    for (const n of first.needs) if (n.name !== 'header') tr[n.key] = blank;
    const r = await extractGuildScreenshot(null, { ocrTranscript: tr, imageSize: { width: 1917, height: 1198 }, rejectLastWeek: true, memoryGate: false });
    expect(r.status).toBe('need_more_ocr');
    expect(r.needs.map((n) => n.name).sort()).toEqual(['card', 'card_name', 'footer', 'table', 'uid']);
  });

  it('sanitises browser transcripts', () => {
    const clean = sanitizeOcrTranscript({
      ok: { text: 'hi', words: [{ text: 'a', confidence: 90, x0: 1, y0: 1, x1: 5, y1: 5 }, { text: 'bad', x0: 'x' }, { text: 'out', confidence: 1, x0: 99999, y0: 1, x1: 100000, y1: 5 }] },
      junk: 5,
    }, { width: 1000, height: 1000 });
    expect(Object.keys(clean)).toEqual(['ok']);
    expect(clean.ok.words).toHaveLength(1);
    expect(() => sanitizeOcrTranscript([], {})).toThrow();
    expect(() => sanitizeOcrTranscript({ k: { words: new Array(2000).fill({ text: 'a', x0: 0, y0: 0, x1: 1, y1: 1 }) } }, {})).toThrow();
  });
});

describe('layout calibration', () => {
  it('maps anchors of a letterboxed wide screenshot back onto the template', async () => {
    const { deriveCalibratedTemplate, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    const W = 2757; const H = 1198; const s = 1917 / W; const off = 420;
    const w = (text, fx) => ({ text, confidence: 90, x0: fx * 1917 + off, y0: 0.1494 * H, x1: 0, y1: 0 });
    const cal = deriveCalibratedTemplate(T, [w('Name', 0.1189), w('Level', 0.2817), w('Status', 0.3719)], [], W, H);
    expect(cal).toBeTruthy();
    expect(cal.calibrated.ax).toBeCloseTo(s, 2);
    expect(cal.calibrated.ay).toBeCloseTo(1, 2);
    expect(cal.tableRect.x * W).toBeCloseTo(T.tableRect.x * 1917 + off, -1);
  });
  it('returns null without enough anchors', async () => {
    const { deriveCalibratedTemplate, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    expect(deriveCalibratedTemplate(T, [{ text: 'Name', confidence: 90, x0: 100, y0: 100 }], [], 1917, 1198)).toBeNull();
  });
});

describe('layout calibration: card and UID', () => {
  it('fits the player card on its own labels', async () => {
    const { applyCardCalibration, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    const W = 2400; const H = 1080; const sc = 0.9;
    const w = (text, x0, y0) => ({ text, confidence: 95, x0, y0 });
    const px = (fx, fy) => [1917 * fx * sc + 1500, 1198 * fy * sc + 40];
    const [px0, py0] = px(0.6826, 0.3418);
    const [, py1] = px(0.6826, 0.8372);
    const cal = applyCardCalibration(T, [w('Personal', px0, py0), w('Highest', px0, py1)], W, H);
    expect(cal.cardCalibrated).toBeTruthy();
    expect(cal.cardRect.x * W).toBeCloseTo(px(T.cardRect.x, 0)[0], -1);
    expect(cal.cardRect.w * W).toBeCloseTo(T.cardRect.w * 1917 * sc, -1);
  });
  it('returns the template unchanged when card labels are missing', async () => {
    const { applyCardCalibration, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    expect(applyCardCalibration(T, [], 2400, 1080)).toBe(T);
  });
  it('reads the ID line position directly when found', async () => {
    const { deriveCalibratedTemplate, GUILD_PAGE_TEMPLATE: T } = await import('./guildActivityExtractor.js');
    const hdr = (t, fx) => ({ text: t, confidence: 90, x0: fx * 1917, y0: 0.1494 * 1198, x1: 0, y1: 0 });
    const bottom = [{ text: 'ID:', confidence: 80, x0: 20, y0: 1000, x1: 45, y1: 1020 }, { text: '0019608928', confidence: 80, x0: 52, y0: 1000, x1: 180, y1: 1020 }];
    const cal = deriveCalibratedTemplate(T, [hdr('Name', 0.1189), hdr('Status', 0.3719)], bottom, 1917, 1198);
    expect(cal.uidRect.y * 1198).toBeCloseTo(1000 - 8, -1);
    expect(cal.uidDigits.starts.length).toBeGreaterThan(0);
  });
});

describe('pickOpenWorldName with the neural (ppocr) reader', () => {
  it('accepts a confident mixed Latin+CJK read', async () => {
    const { pickOpenWorldName } = await import('./guildActivityExtractor.js');
    const pick = pickOpenWorldName([{ lang: 'ppocr_cjk', text: 'Mei零', conf: 99, valid: true }], 20);
    expect(pick).toEqual({ text: 'Mei零', lang: 'ppocr_cjk' });
  });

  it('accepts a weak CJK read when the English read was junk', async () => {
    const { pickOpenWorldName } = await import('./guildActivityExtractor.js');
    const pick = pickOpenWorldName([{ lang: 'ppocr_cjk', text: '彌風薰', conf: 37, valid: true }], 5);
    expect(pick?.text).toBe('彌風薰');
  });

  it('does not swap a clean English name for a much shorter Latin read', async () => {
    const { pickOpenWorldName } = await import('./guildActivityExtractor.js');
    expect(pickOpenWorldName([{ lang: 'ppocr_cjk', text: 'NFE', conf: 92, valid: true }], 12, 'NoooFace')).toBeNull();
    expect(pickOpenWorldName([{ lang: 'ppocr_cjk', text: 'Veyrithe', conf: 89, valid: true }], 57, 'Veyrithe')?.text).toBe('Veyrithe');
  });

  it('keeps client-only neural languages out of server-side passes', async () => {
    const { CLIENT_OPEN_WORLD_LANGS } = await import('./guildActivityExtractor.js');
    expect(CLIENT_OPEN_WORLD_LANGS).toEqual(['ppocr_cjk']);
  });
});

describe('cropped screenshots (ratio/dimension agnostic)', () => {
  it('accepts narrow/short cropped screenshots without pre-OCR aspect or size rejection', async () => {
    const first = await extractGuildScreenshot(null, {
      ocrTranscript: {},
      imageSize: { width: 580, height: 100 },
      memoryGate: false,
    });
    expect(first.status).toBe('need_more_ocr');
  });

  it('recovers rows on a headerless crop via full_crop freeform fallback', async () => {
    const { buildPassSpec } = await import('./guildActivityExtractor.js');
    const W = 580; const H = 100;
    const tr = {};
    const step1 = await extractGuildScreenshot(null, {
      ocrTranscript: tr,
      imageSize: { width: W, height: H },
      rejectLastWeek: true,
      memoryGate: false,
    });
    expect(step1.status).toBe('need_more_ocr');
    for (const n of step1.needs) tr[n.key] = { text: '', words: [] };

    const step2 = await extractGuildScreenshot(null, {
      ocrTranscript: tr,
      imageSize: { width: W, height: H },
      rejectLastWeek: true,
      memoryGate: false,
    });
    expect(step2.status).toBe('need_more_ocr');
    const fullNeed = step2.needs.find((n) => n.name === 'full_crop');
    expect(fullNeed).toBeTruthy();

    const line = [
      { text: 'b', x0: 10, y0: 20, x1: 20, y1: 38, confidence: 70 },
      { text: 'Volt-Z', x0: 45, y0: 20, x1: 110, y1: 38, confidence: 95 },
      { text: 'Guild', x0: 140, y0: 20, x1: 185, y1: 38, confidence: 92 },
      { text: 'Leader', x0: 190, y0: 20, x1: 240, y1: 38, confidence: 92 },
      { text: '100', x0: 270, y0: 20, x1: 300, y1: 38, confidence: 96 },
      { text: 'Online', x0: 330, y0: 20, x1: 385, y1: 38, confidence: 95 },
      { text: '6455', x0: 430, y0: 20, x1: 475, y1: 38, confidence: 96 },
      { text: '3', x0: 520, y0: 20, x1: 532, y1: 38, confidence: 96 },
    ];
    tr[buildPassSpec(fullNeed.rect, fullNeed.crop, fullNeed.ocr, 'eng').key] = {
      text: line.map((w) => w.text).join(' '),
      words: line,
    };

    const done = await extractGuildScreenshot(null, {
      ocrTranscript: tr,
      imageSize: { width: W, height: H },
      submitterIgn: 'Volt-Z',
      submittedBy: 'u1',
      registry: [{ userId: 'u1', ign: 'Volt-Z', uid: '0019608928' }],
      rejectLastWeek: true,
      openWorldLangs: [],
      memoryGate: false,
    });
    expect(['awaiting_confirm', 'flagged']).toContain(done.status);
    expect(done.reasons).not.toContain('full_image_validation_failed');
    expect(done.reasons).not.toContain('table_incomplete');
    expect(done.report.rows).toHaveLength(1);
    expect(done.report.rows[0]).toMatchObject({
      name_raw: 'Volt-Z',
      matched_user_id: 'u1',
      level: 100,
      activity_value: 6455,
      hero_realm_clears: 3,
    });
  });

  it('does not misclassify "Application List" or split "Weekly" as last_week', async () => {
    expect(detectActivityKind('Application List Member Name Positions Level Online Status Weekly Hero Weekly Activity'))
      .toBe('weekly_current');
    expect(detectActivityKind('Member Name Positions Level Online Status Week Weekly Hero Realm Clears Weekly'))
      .toBe('weekly_current');
  });

  it('rejects Weekly Activity (current day) with wrong_week_tab_monday when rejectCurrentWeek is true', async () => {
    const first = await extractGuildScreenshot(null, { ocrTranscript: {}, imageSize: { width: 1917, height: 1198 }, memoryGate: false });
    const key = first.needs.find((n) => n.name === 'header').key;
    const weeklyHeader = { text: "Member Name Positions Level Online Status Weekly Activity Weekly Hero's Realm Clears", words: [] };
    const r = await extractGuildScreenshot(null, {
      ocrTranscript: { [key]: weeklyHeader },
      imageSize: { width: 1917, height: 1198 },
      rejectLastWeek: false,
      rejectCurrentWeek: true,
      memoryGate: false,
    });
    expect(r.status).toBe('rejected');
    expect(r.reasons).toContain('wrong_week_tab_monday');
  });

  it('accepts Last Week Activity when rejectCurrentWeek is true (Monday grace)', async () => {
    const first = await extractGuildScreenshot(null, { ocrTranscript: {}, imageSize: { width: 1917, height: 1198 }, memoryGate: false });
    const key = first.needs.find((n) => n.name === 'header').key;
    const lastWeekHeader = { text: "Member Name Positions Level Online Status Last Week's Activity Weekly Hero's Realm Clears", words: [] };
    const blank = { text: '', words: [] };
    const tr = { [key]: lastWeekHeader };
    for (const n of first.needs) if (n.name !== 'header') tr[n.key] = blank;
    const r = await extractGuildScreenshot(null, {
      ocrTranscript: tr,
      imageSize: { width: 1917, height: 1198 },
      rejectLastWeek: false,
      rejectCurrentWeek: true,
      memoryGate: false,
    });
    expect(r.status).toBe('need_more_ocr');
  });
});
