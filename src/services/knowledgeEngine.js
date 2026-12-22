import { memoryGet, memoryAll, memoryRun, memoryBatch, invalidateTursoCache } from '../database/turso.js';
import { db as memoryDb } from '../database/memoryDb.js';
import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';

// Last synthesis per page and the content it was made from. Indexing a page
// recreates its entries, so an unchanged page gets the same result back without
// another Groq call.
const _synthByPage = new LRUCache({ max: 500, ttl: 6 * 60 * 60 * 1000 });
const _synthTimerByPage = new LRUCache({ max: 500, ttl: 60 * 1000 });

function synthesisHash(page) {
  return createHash('sha256')
    .update(`${page?.title || ''}\n${page?.summary || ''}\n${page?.content || ''}`)
    .digest('hex');
}

const likeContains = (text) => `%${String(text).replace(/[\\%_]/g, '\\$&')}%`;

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// True when `needle` appears in `haystack` at a word boundary (or equals it),
// so short queries like "a" or "ss" cannot substring-match every entry.
function wordBoundaryIncludes(haystack, needle) {
  const h = String(haystack || '').toLowerCase();
  const n = String(needle || '').toLowerCase().trim();
  if (!n) return false;
  if (h === n) return true;
  return new RegExp(`(^|[^a-z0-9])${escapeRegex(n)}([^a-z0-9]|$)`).test(h);
}

function canonicalMatches(nameLower, qLower) {
  if (!qLower || !nameLower) return false;
  if (nameLower === qLower) return true;
  if (qLower.length >= 3 && wordBoundaryIncludes(nameLower, qLower)) return true;
  if (nameLower.length >= 3 && qLower.includes(nameLower)) return true;
  return false;
}

function aliasMatches(alias, qLower) {
  const a = String(alias || '').toLowerCase();
  if (!a || !qLower) return false;
  if (a === qLower) return true;
  if (a.length >= 3 && wordBoundaryIncludes(qLower, a)) return true;
  if (qLower.length >= 3 && wordBoundaryIncludes(a, qLower)) return true;
  return false;
}

// The whole label counts: "Strategic Sword" and "Strategic Spear" are two tabs.
function tabKey(label) {
  return createHash('sha1').update(String(label)).digest('hex').slice(0, 16);
}


export const WUXIA_BUILTIN_ALIASES = {
  'Nameless Sword & Spear': ['nameless', 'nameless sword', 'nameless spear', 'nameless blade', 'dragon spear', 'nameless path', 'sword', 'spear'],
  'Strategic Sword': ['strat sword', 'strategic', 'strategic sword', 'strategy sword', 'scholar sword', 'scholar blade'],
  'Bamboocut': ['bc', 'bamboocut', 'bamboo cut', 'bamboo', 'bamboocut sword', 'bamboo sword', 'slashing sword'],
  'Stonesplit': ['ss', 'stonesplit', 'stone split', 'stone', 'stonesplit hammer', 'earth breaker', 'heavy hammer'],
  'Silkbind': ['sb', 'silkbind', 'silk bind', 'silk', 'silkbind sword', 'precision thread', 'dual blades'],
  'Bellstrike': ['bs', 'bellstrike', 'bell strike', 'bell', 'bell strike staff', 'iron bell', 'staff'],
  'Vernal Umbrella': ['umbrella', 'vernal umbrella', 'spring umbrella', 'fire umbrella', 'qi umbrella', 'support umbrella'],
  'Affinity Stat & Scaling': ['affinity', '20% affinity', 'low affinity', 'affinity scaling', 'affinity cap', 'crit chance', 'affinity math', 'affinity build', 'aff'],
  'Momentum Stat & Scaling': ['momentum', 'momentum scaling', 'momentum cap', 'stamina regen', 'momentum damage', 'posture break', 'mom'],
  'Heirloom Gear & Affixes': ['heirloom', 'heirlooms', 'perfect gear', 'god roll', 'bis gear', 'max roll', 'affix roll', 'tier ceiling', 'reforge'],
  'Breakthrough Relaying': ['relay', 'relaying', 'breakthrough relay', 'carry forward gear', 'heirloom transfer', 'gear relay'],
  'Inner Ways (T0-T5)': ['inner way', 'inner ways', 't0', 't1', 't2', 't3', 't4', 't5', 'passives', 'meridian', 'cultivation'],
  'Best Weapons for Beginners': ['best weapon for beginners', 'beginner weapon', 'best starting weapon', 'starter weapon', 'best weapon', 'weapon tier list', 'tier list', 'weapons for beginners', 'starter duo'],
  'Progression & Combat Power': ['how to get stronger', 'get stronger', 'how do i get stronger', 'progression', 'progression guide', 'increase power', 'raise dps', 'how to level up', 'power scaling', 'character progression', 'gear progression', 'stronger', 'level up', 'improve build'],
  'Gear Attunement & Tuning': ['how to tune', 'tune', 'tuning', 'reforge', 'reforging', 'dps tuning', 'gear tuning', 'weapon tuning', 'path tuning', 'how to optimize build', 'optimize build', 'stat priority', 'precision rate', '100% precision', 'precision cap']
};


export const WUXIA_CORE_KNOWLEDGE_BLOCKS = [
  {
    id: 'core_nameless_path',
    canonical_name: 'Nameless Sword & Spear (Martial Art Path)',
    category: 'Martial Arts',
    aliases: ['nameless sword', 'nameless spear', 'nameless', 'nameless blade', 'spear', 'sword'],
    context: 'The Nameless path in Where Winds Meet is an agile hybrid martial art switching seamlessly between rapid thrusts and wide sweeps. It relies on Critical Procs triggered by Affinity (governed by the game 40% Affinity cap limit).',
    advantages: 'Devastating burst damage on crit procs, high armor-penetration windows, exceptional mobility, and fluid stance transitions between spear and single sword.',
    disadvantages: 'Extreme stat dependency on Affinity. At 20% Affinity (half of the 40% cap limit), critical procs occur only 1 in 5 hits, causing noticeable DPS drop-offs and weak posture pressure.',
    recommendations: 'Push towards the 35%–40% Affinity cap limit before dumping stats into Momentum. Reforge Ring, Amulet, and Wristband slots for flat Affinity. Equip Tier 3+ Inner Ways (such as Flashing Blade or Wind Resonance) to guarantee crit triggers during combo finishers. Use Breakthrough Relaying to preserve max Affinity rolls when elevating gear tiers.'
  },
  {
    id: 'core_crit_precision_pipeline',
    canonical_name: 'Critical Rate & Precision Pipeline vs Affinity',
    category: 'Stats & Mechanics',
    aliases: ['crit rate', 'critical rate', 'max crit rate', 'crit cap', 'precision', 'crit vs affinity'],
    context: 'In Where Winds Meet, Critical Rate has a community-confirmed cap of approximately 80%. Critical hits depend on the Precision check first (boosted by Agility attribute), while Affinity Rate has a separate 40% cap limit (boosted by Momentum attribute).',
    advantages: 'High Crit Rate (up to 80% cap) provides immense burst damage on fast agility weapons like Nameless Sword/Spear, Strategic Sword, and Bamboocut.',
    disadvantages: 'Crit hits require Precision landing first. If your Precision is low, high Crit Rate will not proc reliably against high-evasion elite bosses.',
    recommendations: 'For Agility-based weapons (Nameless Sword/Spear, Strategic Sword, Bamboocut), prioritize Agility and Precision to reach high Crit Rate (up to 80% cap). For Momentum-based weapons (Stonesplit, Bellstrike), prioritize Momentum and Affinity (up to 40% cap).'
  },
  {
    id: 'core_affinity_scaling',
    canonical_name: 'Affinity Stat & Scaling Breakdown',
    category: 'Stats & Mechanics',
    aliases: ['affinity', '20% affinity', 'low affinity', 'affinity scaling', 'affinity cap', 'crit chance', 'aff'],
    context: 'In Where Winds Meet, Affinity is the primary stat governing Critical Strike probability and martial proc frequency. Base Affinity has a 40% cap limit in the game.',
    advantages: 'Reaching closer to the 40% cap limit unlocks consistent critical strike frequency (up to 2 crits in 5 hits), armor bypass, and activates high-tier Inner Way passive synergies.',
    disadvantages: 'Having only 20% Affinity means critting only 1 in 5 hits (half the maximum cap of 40%). This severely hampers weapon paths like Nameless or Strategic Sword whose multipliers depend on crits.',
    recommendations: 'Treat 20% as an early baseline. Target reaching close to the 40% cap limit for end-game boss trials and martial arts consistency. Optimize minor affixes on accessory slots and verify your current cap in the in-game Attributes screen.'
  },
  {
    id: 'core_momentum_scaling',
    canonical_name: 'Momentum Stat & Posture Damage',
    category: 'Stats & Mechanics',
    aliases: ['momentum', 'momentum scaling', 'momentum cap', 'stamina regen', 'posture break', 'mom'],
    context: 'Momentum dictates stamina regeneration rhythm, continuous attack chaining speed, and enemy posture break threshold depletion in Where Winds Meet.',
    advantages: 'Enables relentless combo pressure, rapid posture breaks against elite martial artists, and prevents stamina exhaustion.',
    disadvantages: 'Pure Momentum without sufficient Affinity results in fast hits that lack critical damage.',
    recommendations: 'Balance Momentum with an Affinity target near the 40% cap for balanced martial execution.'
  },
  {
    id: 'core_heirloom_relaying',
    canonical_name: 'Heirloom Gear & Breakthrough Relaying',
    category: 'Gear & Reforging',
    aliases: ['heirloom', 'heirlooms', 'perfect gear', 'god roll', 'breakthrough relay', 'relay', 'reforge'],
    context: 'Heirloom gear pieces possess 4-5 tuned affixes with near-maximum roll ceilings. The Breakthrough Relaying system lets players carry forward maxed affixes into newly unlocked world tiers.',
    advantages: 'Guarantees that perfectly rolled Affinity or Attack stats are never wasted when progressing to higher breakthrough tiers.',
    disadvantages: 'High gold and crafting resource cost; requires locking heirloom pieces before initiating tier breakthrough.',
    recommendations: 'Always lock gear pieces that have tier-ceiling Affinity or Attack affixes. Use Breakthrough Relaying at the Blacksmith rather than blindly dismantling old gold/purple items.'
  },
  {
    id: 'core_strategic_sword',
    canonical_name: 'Strategic Sword Path',
    category: 'Martial Arts',
    aliases: ['strategic sword', 'strat sword', 'scholar sword', 'strategic'],
    context: 'Strategic Sword is a tactical martial path emphasizing parry counters, Qi disruption, and precision weak-point strikes.',
    advantages: 'Superb defensive parry frames, high single-target stagger, and low stamina consumption.',
    disadvantages: 'Slower clear speed in large mob swarms compared to Bamboocut or Stonesplit.',
    recommendations: 'Stack Affinity and Parry Efficiency; chain parry counter-attacks into Qi-burst finishers.'
  },
  {
    id: 'core_bamboocut',
    canonical_name: 'Bamboocut Martial Art Path',
    category: 'Martial Arts',
    aliases: ['bamboocut', 'bc', 'bamboo sword', 'slashing sword'],
    context: 'Fast-paced agile sword discipline focused on bleed application, sweeping wind blades, and rapid aerial dashes.',
    advantages: 'Top-tier mob clearing, high bleed DOT damage, and exceptional gap-closing speed.',
    disadvantages: 'Vulnerable to heavy poise attacks if caught mid-animation.',
    recommendations: 'Stack Attack Speed and Bleed Proc Chance with moderate Affinity.'
  },
  {
    id: 'core_beginner_weapons_tier_list',
    canonical_name: 'Best Weapons for Beginners & Tier List',
    category: 'Martial Arts & Weapons',
    aliases: ['best weapon for beginners', 'beginner weapon', 'best starting weapon', 'starter weapon', 'best weapon', 'weapon tier list', 'tier list', 'weapons for beginners'],
    context: 'In Where Winds Meet, players can equip two weapons simultaneously. Choosing the right starter duo is critical because early Martial Points and Inner Way investments should be focused rather than spread thin.',
    advantages: 'S-Tier Starter: Nameless Sword & Nameless Spear duo unlocks early in the prologue, has clean fluid animations, high aggressive burst, and is the easiest to master. S-Tier Support: Panacea Fan provides healing/cleansing for survivability and team raids. S-Tier Solo: Inkwell Fan allows safe ranged kiting.',
    disadvantages: 'Weapons like Thundercry Blade or Mortal Rope Dart have steep learning curves and animation commitments that can punish beginners who misjudge boss attack patterns.',
    recommendations: 'For beginners, start with the Nameless Sword + Nameless Spear combination for effortless melee aggression, or pair a melee weapon with the Panacea Fan for self-healing. Avoid spreading upgrade materials across too many weapons early on; commit to one primary and one secondary.'
  },
  {
    id: 'core_progression_guide',
    canonical_name: 'Character Progression & How to Get Stronger',
    category: 'Progression & Guides',
    aliases: ['how to get stronger', 'get stronger', 'how do i get stronger', 'progression', 'progression guide', 'increase power', 'raise dps', 'how to level up', 'power scaling', 'character progression', 'gear progression', 'stronger', 'level up', 'improve build'],
    context: 'Getting stronger in Where Winds Meet (燕云十六声) is driven by four core progression pillars: 1. Core Stat Caps (100% Precision Rate first, then up to 40% Affinity and 80% Crit Rate); 2. Martial Art Proficiencies & Inner Ways (T0–T5 passives); 3. Heirloom Gear & Breakthrough Relaying (carrying forward max-rolled affixes); 4. Reforging & Tuning weapon stats to match your specific path.',
    advantages: 'Following the structured progression roadmap prevents wasted crafting materials, guarantees 100% precision hits (eliminating Abrasion damage penalties), and maximizes end-game boss DPS.',
    disadvantages: 'Upgrading gear indiscriminately without locking tier-ceiling affixes can waste valuable Relic Shards and Gold during world tier breakthroughs.',
    recommendations: '1. Priority 1: Aim for 100% Precision Rate (yellow cap) on gear so your hits never degrade into Abrasion; 2. Priority 2: Push Affinity towards the 37–40% cap limit to unlock frequent critical procs; 3. Priority 3: Allocate Inner Way nodes that match your active weapon duo; 4. Priority 4: Use Breakthrough Relaying to preserve your best affix rolls as you advance world tiers.'
  },
  {
    id: 'core_tuning_stat_bible',
    canonical_name: 'Gear Attunement & Universal DPS Tuning Priorities',
    category: 'Stats & Mechanics',
    aliases: ['how to tune', 'tune', 'tuning', 'reforge', 'reforging', 'dps tuning', 'gear tuning', 'weapon tuning', 'path tuning', 'how to optimize build', 'optimize build', 'stat priority', 'precision rate', '100% precision'],
    context: 'Tuning in Where Winds Meet is the process of optimizing weapon affixes, stat thresholds, and heirloom relic layers for peak martial performance.',
    advantages: 'Properly tuned gear synergizes weapon path damage bonuses, guarantees critical strike procs, and prevents stamina/endurance exhaustion during lengthy boss encounters.',
    disadvantages: 'Over-investing in pure Attack without reaching the 100% Precision threshold causes attacks to suffer Abrasion penalties, resulting in drastically lower actual DPS.',
    recommendations: 'Tuning Order: 1. Precision Rate (aim for 100% yellow cap) → 2. Max Physical Attack → 3. Affinity Rate (aim for 37–40% cap) → 4. Weapon Path DMG Boost% → 5. Momentum / Stamina. Visit the Refinery with Refine Stones to reroll non-optimal minor affixes.'
  },
  {
    id: 'core_stonesplit',
    canonical_name: 'Stonesplit Hammer Path',
    category: 'Martial Arts',
    aliases: ['stonesplit', 'stonesplit hammer', 'ss', 'heavy hammer'],
    context: 'Heavy-impact blunt weapon path specializing in armor destruction, super armor poise frames, and devastating charge smashes.',
    advantages: 'Massive single-hit damage, innate armor penetration, and unyielding hyper-armor during heavy strikes.',
    disadvantages: 'Slow attack wind-ups and limited mobility; punishes missed swings heavily.',
    recommendations: 'Focus on Momentum and Physical Damage% affixes; break through Stoneheart Relic for bonus base attack.'
  },
  {
    id: 'core_silkbind',
    canonical_name: 'Silkbind Dual Blades Path',
    category: 'Martial Arts',
    aliases: ['silkbind', 'silkbind dual blades', 'sb', 'dual blades'],
    context: 'Ultra-fast dual-wielding flurry path chaining rapid precision slashes and acrobatic thread binds.',
    advantages: 'Highest hit count in the game, high critical proc frequency, and fluid evasion cancel windows.',
    disadvantages: 'Requires high Affinity near the 40% cap to avoid weak base hit tick damage.',
    recommendations: 'Push Affinity to cap, add Stamina Max affixes, and unlock Silken Flow Inner Way.'
  },
  {
    id: 'core_bellstrike',
    canonical_name: 'Bellstrike Staff Path',
    category: 'Martial Arts',
    aliases: ['bellstrike', 'bellstrike staff', 'bs', 'staff'],
    context: 'Resonant staff discipline generating wide sonic waves, AoE crowd control, and stagger cascades.',
    advantages: 'Superior multi-target area control, wide hitboxes, and steady posture break pressure.',
    disadvantages: 'Lower burst on isolated single bosses; higher stamina/Qi consumption.',
    recommendations: 'Increase Momentum for AoE wave amplification; pair with Bellcore heirloom breakthrough.'
  },
  {
    id: 'core_vernal_umbrella',
    canonical_name: 'Vernal Umbrella Path',
    category: 'Martial Arts',
    aliases: ['vernal umbrella', 'umbrella', 'spring umbrella'],
    context: 'Graceful defensive/counter weapon delivering deflection barriers, glide maneuvers, and precision thrusts.',
    advantages: 'Exceptional parry safety, damage negation shields, and aerial flexibility.',
    disadvantages: 'Lower baseline burst; relies on perfect deflection timing for retaliatory counters.',
    recommendations: 'Stack Deflection Efficiency and moderate Affinity (20–30%); unlock Blooming Guard Inner Way.'
  },
  {
    id: 'core_heavenquaker',
    canonical_name: 'Heavenquaker Spear Path',
    category: 'Martial Arts',
    aliases: ['heavenquaker', 'heavenquaker spear', 'quake spear'],
    context: 'Heavy polearm discipline unleashing earth-shattering sweeps, long thrusts, and area shockwaves.',
    advantages: 'Massive skill burst damage, high stagger, and sweeping crowd control.',
    disadvantages: 'Stamina-intensive; leaves recovery gaps on whiffed charge attacks.',
    recommendations: 'Prioritize Momentum and Stamina Recovery affixes; breakthrough Quake Core heirloom.'
  },
  {
    id: 'core_thundercry',
    canonical_name: 'Thundercry Blade Path',
    category: 'Martial Arts',
    aliases: ['thundercry', 'thundercry blade', 'thunder blade'],
    context: 'Lightning-infused heavy blade focusing on charged shock strikes, high crit multipliers, and electrified bursts.',
    advantages: 'Tremendous burst on charged releases; high critical strike damage ceiling.',
    disadvantages: 'Steep learning curve and animation commitments; vulnerable during charge build-ups.',
    recommendations: 'Stack Affinity and Elemental Penetration; select Inner Ways that reduce charge duration.'
  },
  {
    id: 'core_panacea_fan',
    canonical_name: 'Panacea Fan Path',
    category: 'Martial Arts',
    aliases: ['panacea fan', 'panacea', 'healing fan', 'medic fan'],
    context: 'Support and sustain discipline offering vital Qi healing, status cleanses, and mid-range wind slicing.',
    advantages: 'Invaluable party support, self-sustain in prolonged boss encounters, and safe spacing.',
    disadvantages: 'Lower raw DPS output compared to primary damage paths.',
    recommendations: 'Pair with high-DPS melee weapon (Nameless Sword or Bamboocut); stack Healing Efficiency and Qi Regen.'
  }
];




export function preprocessBlockKnowledge(block, page) {
  if (!block || !block.data) return null;
  const pageTitle = page?.title || 'Where Winds Meet Guide';

  if (block.type === 'tabs' && Array.isArray(block.data.tabs)) {
    return block.data.tabs.map(tab => {
      const label = tab.label || '';
      return {
        title: `${pageTitle} - ${label}`,
        type: 'build_tab',
        context: `Wiki build section covering ${label} in ${pageTitle}.`,
        content: JSON.stringify(tab.blocks || []).slice(0, 500)
      };
    });
  }

  if (block.type === 'table' && block.data) {
    return [{
      title: block.data.title || `${pageTitle} Data Table`,
      type: 'data_table',
      context: `Wiki statistical table for ${pageTitle}.`,
      content: `Headers: ${(block.data.headers || []).join(', ')}. Sample rows: ${(block.data.rows || []).slice(0, 5).map(r => Array.isArray(r) ? r.join(' | ') : JSON.stringify(r)).join('; ')}`
    }];
  }

  return null;
}




export async function unindexWikiPage(pageId) {
  if (!pageId) return;
  try {
    await memoryRun('DELETE FROM wiki_knowledge_entities WHERE page_id = ?', [pageId]);
    invalidateTursoCache('wiki_knowledge_entities');
    console.log(`🧠 [KnowledgeEngine] Cleaned entity index for page ${pageId}`);
  } catch (err) {
    console.warn(`⚠️ [KnowledgeEngine] Failed to unindex page ${pageId}:`, err.message);
  }
}





export async function synthesizeWikiPageWithGroq(page) {
  if (!page || (!page.content && !page.summary)) return null;
  try {
    const { callGroqAPIWithChain } = await import('../utils/modelRouter.js');
    const prompt = `You are a Wuxia Knowledge Synthesizer for "Where Winds Meet" (燕云十六声).
Analyze this wiki page and output structured JSON:
{
  "summary": "1-2 sentence core mechanics overview",
  "advantages": "key strengths and benefits",
  "disadvantages": "weaknesses, minimum stat bottlenecks, risks",
  "recommendations": "concrete build/gear/tuning suggestions",
  "aliases": ["player", "slang", "abbreviations"]
}

Title: ${page.title}
Category: ${page.category || 'General'}
Content: ${(page.content || page.summary || '').slice(0, 1500)}

Output JSON ONLY:`;

    const { content } = await callGroqAPIWithChain([
      { role: 'user', content: prompt }
    ], ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'], 500, 'general', null, null);

    const jsonMatch = content?.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
  } catch (err) {
    console.warn(`[KnowledgeEngine] Automatic Groq page synthesis skipped:`, err.message);
  }
  return null;
}





export async function indexSingleWikiPage(pageId) {
  if (!pageId) return;
  try {
    const page = await memoryGet('SELECT id, slug, title, category, content, content_blocks, tags, summary, game_version, status, updated_at FROM guide_pages WHERE id = ?', [pageId]);
    if (!page) {
      await unindexWikiPage(pageId);
      return;
    }


    if (page.status !== 'published') {
      await unindexWikiPage(pageId);
      return;
    }


    await memoryRun('DELETE FROM wiki_knowledge_entities WHERE page_id = ?', [page.id]);

    let blocks = [];
    try {
      if (page.content_blocks) {
        blocks = typeof page.content_blocks === 'string' ? JSON.parse(page.content_blocks) : page.content_blocks;
      }
    } catch (e) {
      blocks = [];
    }

    const now = Date.now();
    const rootAliases = [page.slug, page.title.toLowerCase()];
    if (page.tags) {
      page.tags.split(',').map(t => t.trim().toLowerCase()).forEach(t => {
        if (t && !rootAliases.includes(t)) rootAliases.push(t);
      });
    }

    const entities = [{
      id: `entity_page_${page.id}`,
      canonical_name: page.title,
      entity_type: 'guide_page',
      category: page.category || 'General',
      page_id: page.id,
      block_id: null,
      attributes_json: JSON.stringify({
        summary: page.summary || '',
        game_version: page.game_version || '',
        slug: page.slug
      }),
      aliases_json: JSON.stringify(rootAliases),
      created_at: now,
      updated_at: now
    }];


    for (const block of blocks) {
      if (!block || !block.type || !block.data) continue;

      if (block.type === 'tabs' && Array.isArray(block.data.tabs)) {
        for (const tab of block.data.tabs) {
          const tabLabel = tab.label || '';
          const matchedKey = Object.keys(WUXIA_BUILTIN_ALIASES).find(k => tabLabel.toLowerCase().includes(k.toLowerCase()));
          const aliases = matchedKey ? WUXIA_BUILTIN_ALIASES[matchedKey] : [tabLabel.toLowerCase()];

          entities.push({
            id: `entity_tab_${page.id}_${tabKey(tabLabel)}`,
            canonical_name: `${page.title} - ${tabLabel}`,
            entity_type: 'build_path',
            category: page.category || 'Builds',
            page_id: page.id,
            block_id: block.id || null,
            attributes_json: JSON.stringify({
              tab_label: tabLabel,
              page_slug: page.slug,
              nested_blocks: tab.blocks || []
            }),
            aliases_json: JSON.stringify(aliases),
            created_at: now,
            updated_at: now
          });
        }
      } else if (block.type === 'table' && block.data) {
        const tableTitle = block.data.title || `${page.title} Data Table`;
        entities.push({
          id: `entity_tbl_${page.id}_${block.id || Date.now()}`,
          canonical_name: tableTitle,
          entity_type: 'data_table',
          category: page.category || 'Stats',
          page_id: page.id,
          block_id: block.id || null,
          attributes_json: JSON.stringify({
            headers: block.data.headers || [],
            rows: block.data.rows || []
          }),
          aliases_json: JSON.stringify([tableTitle.toLowerCase(), 'affix table', 'stat table']),
          created_at: now,
          updated_at: now
        });
      }
    }

    for (const ent of entities) {
      await memoryRun(`
        INSERT INTO wiki_knowledge_entities (id, canonical_name, entity_type, category, page_id, block_id, attributes_json, aliases_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(canonical_name) DO UPDATE SET
          entity_type = excluded.entity_type,
          category = excluded.category,
          page_id = excluded.page_id,
          block_id = excluded.block_id,
          attributes_json = excluded.attributes_json,
          aliases_json = excluded.aliases_json,
          updated_at = excluded.updated_at
      `, [ent.id, ent.canonical_name, ent.entity_type, ent.category, ent.page_id, ent.block_id, ent.attributes_json, ent.aliases_json, ent.created_at, ent.updated_at]);
    }

    invalidateTursoCache('wiki_knowledge_entities');
    console.log(`🧠 [KnowledgeEngine] Live-indexed page "${page.title}" (${entities.length} entities)`);


    // Debounced and hash-gated: rapid saves of the same page collapse into
    // one synthesis, and unchanged content is not re-synthesized.
    const prevTimer = _synthTimerByPage.get(page.id);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      _synthTimerByPage.delete(page.id);
      (async () => {
        try {
          const hash = synthesisHash(page);
          const known = _synthByPage.get(page.id);
          const synth = known?.hash === hash ? known.synth : await synthesizeWikiPageWithGroq(page);
          if (synth) {
            _synthByPage.set(page.id, { hash, synth });
            // Skip if the page changed (or was unpublished) while Groq ran,
            // so stale synthesis cannot overwrite a newer edit.
            const fresh = await memoryGet('SELECT status, updated_at FROM guide_pages WHERE id = ?', [page.id]).catch(() => null);
            if (!fresh || fresh.status !== 'published' || fresh.updated_at !== page.updated_at) return;
            const updatedAttrs = {
              summary: synth.summary || page.summary || '',
              advantages: synth.advantages || '',
              disadvantages: synth.disadvantages || '',
              recommendations: synth.recommendations || '',
              slug: page.slug
            };
            const extraAliases = Array.isArray(synth.aliases)
              ? synth.aliases.filter(a => typeof a === 'string').map(a => a.toLowerCase())
              : [];
            const mergedAliases = [...new Set([...rootAliases, ...extraAliases])];

            // Only write over the entity row this indexing pass created.
            await memoryRun(`
              UPDATE wiki_knowledge_entities
              SET attributes_json = ?, aliases_json = ?, updated_at = ?
              WHERE id = ? AND updated_at = ?
            `, [JSON.stringify(updatedAttrs), JSON.stringify(mergedAliases), Date.now(), `entity_page_${page.id}`, now]);
            console.log(`🤖 [Groq Auto-Knowledge] Synthesized knowledge blocks for "${page.title}"`);
          }
        } catch (err) {
          console.warn(`[Groq Auto-Knowledge] Background synthesis skipped:`, err.message);
        }
      })();
    }, 2000);
    timer.unref?.();
    _synthTimerByPage.set(page.id, timer);
  } catch (err) {
    console.error(`❌ [KnowledgeEngine] Live indexing failed for page ${pageId}:`, err.message);
  }
}




export async function reindexWikiKnowledge() {
  console.log('🧠 [KnowledgeEngine] Starting full wiki knowledge indexing...');
  try {
    const pages = await memoryAll(`
      SELECT id, slug, title, category, content, content_blocks, tags, summary, game_version
      FROM guide_pages
      WHERE status = 'published'
    `);

    if (!pages || pages.length === 0) {
      console.log('🧠 [KnowledgeEngine] No published wiki pages found to index.');
      return { totalIndexed: 0 };
    }

    const entities = [];
    const now = Date.now();

    for (const page of pages) {
      let blocks = [];
      try {
        if (page.content_blocks) {
          blocks = typeof page.content_blocks === 'string' ? JSON.parse(page.content_blocks) : page.content_blocks;
        }
      } catch (e) {
        blocks = [];
      }


      const rootAliases = [page.slug, page.title.toLowerCase()];
      if (page.tags) {
        page.tags.split(',').map(t => t.trim().toLowerCase()).forEach(t => {
          if (t && !rootAliases.includes(t)) rootAliases.push(t);
        });
      }

      entities.push({
        id: `entity_page_${page.id}`,
        canonical_name: page.title,
        entity_type: 'guide_page',
        category: page.category || 'General',
        page_id: page.id,
        block_id: null,
        attributes_json: JSON.stringify({
          summary: page.summary || '',
          game_version: page.game_version || '',
          slug: page.slug
        }),
        aliases_json: JSON.stringify(rootAliases),
        created_at: now,
        updated_at: now
      });


      for (const block of blocks) {
        if (!block || !block.type || !block.data) continue;

        if (block.type === 'tabs' && Array.isArray(block.data.tabs)) {
          for (const tab of block.data.tabs) {
            const tabLabel = tab.label || '';
            const matchedKey = Object.keys(WUXIA_BUILTIN_ALIASES).find(k => tabLabel.toLowerCase().includes(k.toLowerCase()));
            const aliases = matchedKey ? WUXIA_BUILTIN_ALIASES[matchedKey] : [tabLabel.toLowerCase()];

            entities.push({
              id: `entity_tab_${page.id}_${tabKey(tabLabel)}`,
              canonical_name: `${page.title} - ${tabLabel}`,
              entity_type: 'build_path',
              category: page.category || 'Builds',
              page_id: page.id,
              block_id: block.id || null,
              attributes_json: JSON.stringify({
                tab_label: tabLabel,
                page_slug: page.slug,
                nested_blocks: tab.blocks || []
              }),
              aliases_json: JSON.stringify(aliases),
              created_at: now,
              updated_at: now
            });
          }
        } else if (block.type === 'table' && block.data) {
          const tableTitle = block.data.title || `${page.title} Data Table`;
          entities.push({
            id: `entity_tbl_${page.id}_${block.id || Date.now()}`,
            canonical_name: tableTitle,
            entity_type: 'data_table',
            category: page.category || 'Stats',
            page_id: page.id,
            block_id: block.id || null,
            attributes_json: JSON.stringify({
              headers: block.data.headers || [],
              rows: block.data.rows || []
            }),
            aliases_json: JSON.stringify([tableTitle.toLowerCase(), 'affix table', 'stat table']),
            created_at: now,
            updated_at: now
          });
        }
      }
    }


    for (const ent of entities) {
      await memoryRun(`
        INSERT INTO wiki_knowledge_entities (id, canonical_name, entity_type, category, page_id, block_id, attributes_json, aliases_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(canonical_name) DO UPDATE SET
          entity_type = excluded.entity_type,
          category = excluded.category,
          page_id = excluded.page_id,
          block_id = excluded.block_id,
          attributes_json = excluded.attributes_json,
          aliases_json = excluded.aliases_json,
          updated_at = excluded.updated_at
      `, [ent.id, ent.canonical_name, ent.entity_type, ent.category, ent.page_id, ent.block_id, ent.attributes_json, ent.aliases_json, ent.created_at, ent.updated_at]);
    }

    console.log(`✅ [KnowledgeEngine] Successfully indexed ${entities.length} entities across ${pages.length} pages.`);
    return { totalIndexed: entities.length, pagesCount: pages.length };
  } catch (err) {
    console.error('❌ [KnowledgeEngine] Indexing failed:', err.message);
    return { error: err.message };
  }
}





export async function searchKnowledge(query, limit = 4) {
  if (!query || typeof query !== 'string') return [];
  const qLower = query.toLowerCase().trim();
  const matchedEntities = [];

  try {

    for (const core of WUXIA_CORE_KNOWLEDGE_BLOCKS) {
      const canonicalHit = canonicalMatches(core.canonical_name.toLowerCase(), qLower);
      const aliasHit = core.aliases.some(a => aliasMatches(a, qLower));

      if (canonicalHit || aliasHit) {
        matchedEntities.push({
          entity: {
            id: core.id,
            canonical_name: core.canonical_name,
            entity_type: 'wuxia_core_block',
            category: core.category,
            page_id: null,
            attributes_json: JSON.stringify({
              context: core.context,
              advantages: core.advantages,
              disadvantages: core.disadvantages,
              recommendations: core.recommendations
            }),
            aliases_json: JSON.stringify(core.aliases)
          },
          score: canonicalHit ? 1.0 : 0.95,
          matchType: 'wuxia_core_match'
        });
      }
    }


    try {
      // Narrow in SQL first instead of loading every entity on each query: the
      // name contains the query, or the question contains the name or an alias.
      const likeQ = likeContains(qLower);
      const allEntities = await memoryAll(`
        SELECT e.*
        FROM wiki_knowledge_entities e
        LEFT JOIN guide_pages p ON e.page_id = p.id
        WHERE (p.status = 'published' OR e.page_id IS NULL)
          AND (
            e.canonical_name LIKE ? ESCAPE '\\' OR e.aliases_json LIKE ? ESCAPE '\\'
            OR instr(?, lower(e.canonical_name)) > 0
            OR (json_valid(e.aliases_json) AND EXISTS (
              SELECT 1 FROM json_each(e.aliases_json) a WHERE length(a.value) > 1 AND instr(?, lower(a.value)) > 0
            ))
          )
        LIMIT 50
      `, [likeQ, likeQ, qLower, qLower]);
      for (const ent of allEntities) {
        let aliases = [];
        try { aliases = JSON.parse(ent.aliases_json || '[]'); } catch {}

        const canonicalHit = canonicalMatches(ent.canonical_name.toLowerCase(), qLower);
        const aliasHit = aliases.some(a => aliasMatches(a, qLower));

        if (canonicalHit || aliasHit) {
          const alreadyIn = matchedEntities.some(m => m.entity.canonical_name === ent.canonical_name);
          if (!alreadyIn) {
            let score = 0.9;
            if (canonicalHit) score += 0.1;
            matchedEntities.push({
              entity: ent,
              score: score,
              matchType: canonicalHit ? 'canonical' : 'alias'
            });
          }
        }
      }
    } catch {}


    try {
      const pageLike = likeContains(query);
      const pageHits = await memoryAll(`
        SELECT id, slug, title, category, content, content_blocks, summary, tags
        FROM guide_pages
        WHERE status = 'published'
          AND (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
        LIMIT 10
      `, [pageLike, pageLike, pageLike, pageLike]);

      for (const page of pageHits) {
        const alreadyIn = matchedEntities.some(m => m.entity.page_id === page.id || m.entity.canonical_name === page.title);
        if (!alreadyIn) {
          matchedEntities.push({
            entity: {
              id: `entity_page_${page.id}`,
              canonical_name: page.title,
              entity_type: 'guide_page',
              category: page.category,
              page_id: page.id,
              attributes_json: JSON.stringify({ summary: page.summary, slug: page.slug }),
              aliases_json: '[]'
            },
            score: 0.7,
            matchType: 'fts_text',
            rawPage: page
          });
        }
      }
    } catch {}


    matchedEntities.sort((a, b) => b.score - a.score);
    const topCandidates = matchedEntities.slice(0, limit);


    return topCandidates.map(c => {
      let attrs = {};
      try { attrs = JSON.parse(c.entity.attributes_json || '{}'); } catch {}
      return {
        canonical_name: c.entity.canonical_name,
        category: c.entity.category,
        entity_type: c.entity.entity_type,
        page_id: c.entity.page_id,
        score: c.score,
        summary: attrs.context || attrs.summary || '',
        advantages: attrs.advantages || '',
        disadvantages: attrs.disadvantages || '',
        recommendations: attrs.recommendations || '',
        data: attrs
      };
    });
  } catch (err) {
    console.warn('⚠️ [KnowledgeEngine] Search failed:', err.message);
    return [];
  }
}




// (likeContains is defined near the top of this file.)

export async function processKnowledgeDiscovery({ facts, sourceMeta }) {
  if (!facts || !Array.isArray(facts) || facts.length === 0) return { actions: [] };

  const actions = [];
  const now = Date.now();
  const userId = sourceMeta?.userId || 'unknown';
  const username = sourceMeta?.username || 'Wanderer';
  const channelId = sourceMeta?.channelId || '';
  const messageId = sourceMeta?.messageId || '';
  const evidenceUrl = sourceMeta?.imageUrl || '';

  for (const fact of facts) {
    const { entityName, fieldName, observedValue, confidence = 0.9, rawReason = '' } = fact;
    if (!entityName || !fieldName || !observedValue) continue;

    try {

      const entity = await memoryGet(`
        SELECT * FROM wiki_knowledge_entities WHERE canonical_name LIKE ? ESCAPE '\\' LIMIT 1
      `, [likeContains(entityName)]);

      const page = entity?.page_id
        ? await memoryGet("SELECT * FROM guide_pages WHERE id = ? AND status = 'published'", [entity.page_id])
        : await memoryGet("SELECT * FROM guide_pages WHERE title LIKE ? ESCAPE '\\' AND status = 'published' LIMIT 1", [likeContains(entityName)]);

      if (!page) {

        const obsId = globalThis.crypto.randomUUID();
        await memoryRun(`
          INSERT INTO wiki_knowledge_observations (id, entity_name, field_name, observed_value, source_type, source_user_id, source_message_id, channel_id, evidence_ref, confidence, occurrence_count, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'accumulating', ?, ?)
        `, [obsId, entityName, fieldName, String(observedValue), sourceMeta?.sourceType || 'user_text', userId, messageId, channelId, evidenceUrl, confidence, now, now]);

        actions.push({ type: 'observation_logged', entityName, fieldName });
        continue;
      }


      // One row per person, and only the same value counts as confirmation.
      const sameValue = await memoryAll(`
        SELECT * FROM wiki_knowledge_observations
        WHERE entity_name = ? AND field_name = ? AND observed_value = ? AND status = 'accumulating'
      `, [entityName, fieldName, String(observedValue)]);
      const existingObs = sameValue.find(o => o.source_user_id === userId) || null;

      const occurrenceCount = new Set([...sameValue.map(o => o.source_user_id), userId]).size;

      const openProposal = await memoryGet(`
        SELECT id FROM wiki_knowledge_proposals
        WHERE page_id = ? AND field_target = ? AND proposed_value = ? AND status = 'PENDING' LIMIT 1
      `, [page.id, fieldName, String(observedValue)]);
      if (openProposal) continue;


      const isHighConfidence = confidence >= 0.88;
      const hasScreenshot = sourceMeta?.sourceType === 'screenshot' && evidenceUrl;
      const isMultiUserConfirmed = occurrenceCount >= 3;

      if ((isHighConfidence && hasScreenshot) || isMultiUserConfirmed) {
        const proposalId = globalThis.crypto.randomUUID();
        const changeReason = rawReason || `Image analysis from ${username} revealed ${fieldName}: ${observedValue}.`;

        await memoryRun(`
          INSERT INTO wiki_knowledge_proposals (
            id, page_id, entity_id, field_target, current_value, proposed_value,
            change_type, reason, evidence_type, evidence_payload, ai_confidence,
            evidence_strength, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'stat_update', ?, ?, ?, ?, 'HIGH', 'PENDING', ?)
        `, [
          proposalId,
          page.id,
          entity?.id || null,
          fieldName,
          'Current Wiki Value',
          String(observedValue),
          changeReason,
          hasScreenshot ? 'screenshot_verified' : 'multi_user_corroborated',
          JSON.stringify({
            userId,
            username,
            imageUrl: evidenceUrl,
            occurrenceCount,
            channelId,
            messageId
          }),
          confidence,
          now
        ]);


        await memoryRun(`
          INSERT INTO wiki_evidence_log (id, proposal_id, observation_id, user_id, user_reliability, evidence_type, evidence_data, created_at)
          VALUES (?, ?, ?, ?, 1.0, ?, ?, ?)
        `, [
          globalThis.crypto.randomUUID(),
          proposalId,
          existingObs?.id || null,
          userId,
          hasScreenshot ? 'screenshot' : 'user_text',
          evidenceUrl || String(observedValue),
          now
        ]);

        for (const obs of sameValue) {
          await memoryRun(`UPDATE wiki_knowledge_observations SET status = 'elevated', updated_at = ? WHERE id = ?`, [now, obs.id]);
        }

        console.log(`🤖 [KnowledgeEngine] High-confidence AI Proposal generated: ${entityName} -> ${fieldName} = ${observedValue}`);
        actions.push({ type: 'proposal_created', proposalId, entityName, fieldName, observedValue });
      } else {

        if (existingObs) {
          await memoryRun(`
            UPDATE wiki_knowledge_observations
            SET occurrence_count = occurrence_count + 1, confidence = MAX(confidence, ?), updated_at = ?
            WHERE id = ?
          `, [confidence, now, existingObs.id]);
        } else {
          const obsId = globalThis.crypto.randomUUID();
          await memoryRun(`
            INSERT INTO wiki_knowledge_observations (id, entity_name, field_name, observed_value, source_type, source_user_id, source_message_id, channel_id, evidence_ref, confidence, occurrence_count, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'accumulating', ?, ?)
          `, [obsId, entityName, fieldName, String(observedValue), sourceMeta?.sourceType || 'user_text', userId, messageId, channelId, evidenceUrl, confidence, now, now]);
        }
        actions.push({ type: 'observation_accumulated', entityName, fieldName, count: occurrenceCount });
      }
    } catch (err) {
      console.error(`❌ [KnowledgeEngine] Error evaluating fact:`, err.message);
    }
  }

  return { actions };
}




export async function approveProposal(proposalId, reviewer) {
  const now = Date.now();
  const proposal = await memoryGet('SELECT * FROM wiki_knowledge_proposals WHERE id = ?', [proposalId]);
  if (!proposal) throw new Error('Proposal not found');
  if (proposal.status !== 'PENDING') throw new Error(`Proposal already ${proposal.status}`);

  const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [proposal.page_id]);
  if (!page) throw new Error('Target wiki page not found');

  // A proposal is a single value without a place in the page, so it cannot be
  // written into the text automatically. The page is flagged for an editor
  // instead of getting a new version with the same content, and the approved
  // value is kept in page metadata so an editor can see what was approved.
  let metadata = {};
  try { metadata = page.metadata ? JSON.parse(page.metadata) : {}; } catch { metadata = page.metadata ? { legacyMetadata: page.metadata } : {}; }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) metadata = { legacyMetadata: metadata };
  metadata.approvedProposal = {
    proposalId,
    field: proposal.field_target,
    value: proposal.proposed_value,
    approvedBy: reviewer.username || 'Moderator',
    approvedAt: now
  };
  try {
    await memoryBatch([
      {
        sql: "UPDATE wiki_knowledge_proposals SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'PENDING'",
        args: [reviewer.username || 'Moderator', now, proposalId],
        mustChange: true
      },
      { sql: 'UPDATE guide_pages SET needs_update = 1, metadata = ? WHERE id = ?', args: [JSON.stringify(metadata), page.id] }
    ]);
  } catch (err) {
    if (err.code === 'NOTHING_CHANGED') throw new Error('Proposal was already reviewed');
    throw err;
  }
  invalidateTursoCache('guide_pages');
  invalidateTursoCache('wiki_knowledge_proposals');

  console.log(`✅ [KnowledgeEngine] Proposal ${proposalId} approved by ${reviewer.username}. Page flagged for an editor.`);
  return { success: true, applied: false, pageId: page.id, field: proposal.field_target, value: proposal.proposed_value };
}




export async function rejectProposal(proposalId, reviewer, notes = '') {
  const now = Date.now();
  const proposal = await memoryGet('SELECT * FROM wiki_knowledge_proposals WHERE id = ?', [proposalId]);
  if (!proposal) throw new Error('Proposal not found');

  const result = await memoryRun(`
    UPDATE wiki_knowledge_proposals
    SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, moderator_notes = ?
    WHERE id = ? AND status = 'PENDING'
  `, [reviewer.username || 'Moderator', now, notes || 'Rejected by moderator', proposalId]);
  if (result?.rowsAffected === 0) throw new Error('Proposal was already reviewed');

  invalidateTursoCache('wiki_knowledge_proposals');
  console.log(`🛑 [KnowledgeEngine] Proposal ${proposalId} rejected by ${reviewer.username}`);
  return { success: true };
}
