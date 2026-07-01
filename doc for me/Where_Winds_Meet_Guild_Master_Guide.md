# Where Winds Meet (燕云十六声) — Guild Master Handbook

**Last updated:** June 2026 (Patch ~1.7 / 1.8, Liangzhou content)
**Compiled for:** Guild leadership — distribute freely to members.

> **How to read this guide:** Every section is written to answer one question: *"What do I actually need to do?"* Path names, weapon names, stat targets, and gear set bonuses are fact-checked against Fextralife, MetaForge, KeenGamer, BlueStacks, Steam Community, Reddit theorycrafters, CN client data (燕云十六声 official sources), and community calculators (wherewindsmeetcalculator.com). Where data could not be confirmed, it is marked ⚪ UNKNOWN rather than guessed.

---

## Table of Contents

1. [Build System Overview](#1-build-system-overview)
2. [All 8 Martial Art Paths](#2-all-8-martial-art-paths)
3. [Complete Weapon Database](#3-complete-weapon-database)
4. [Combat Stats & the Damage Pipeline](#4-combat-stats--the-damage-pipeline)
5. [Gear Attunement & Tuning — The Stat Bible](#5-gear-attunement--tuning--the-stat-bible)
6. [Gear Sets Database](#6-gear-sets-database)
7. [Inner Ways Reference](#7-inner-ways-reference)
8. [Build Cards — Per Path](#8-build-cards--per-path)
9. [Guild War (GvG 30v30) Strategy](#9-guild-war-gvg-30v30-strategy)
10. [Content Quick-Reference Loadouts](#10-content-quick-reference-loadouts)
11. [Progression Timeline & Common Mistakes](#11-progression-timeline--common-mistakes)
12. [Sources](#12-sources)

---

## 1. Build System Overview

A "build" in Where Winds Meet is **five layers stacked together**:

| Layer | What it is | Key rule |
|---|---|---|
| **1. Two equipped weapons** | Each weapon carries its own Martial Art style. You swap between them mid-fight via Tab. | Your weapon pair defines your Path identity. |
| **2. Martial Path** | The "class" your weapon pair belongs to (e.g., Bellstrike–Splendor, Bamboocut–Wind). Determines which Inner Ways and stat scaling matter. | There are **8 confirmed Paths** — see §2. |
| **3. Inner Ways** | 4-slot passive core (37 total Inner Ways exist). Always-on or conditional-trigger passives. Weapon-specific investment — points do NOT transfer between weapons. | **Invest in your main weapon first.** This is more impactful than gear. |
| **4. Mystic Skills** | Active ability bar. Up to 8 equipped (2 rows of 4, swap mid-fight). NOT tied to weapon — any weapon can use any Mystic Skill. ~40 total, split into Offensive (cost Vitality), General (free), and Exploration. | Run 2–3 combat skills + 1–2 utility/exploration. |
| **5. Gear** | Armor sets (Head/Chest/Gloves/Pants/Boots) + Weapon/Accessory sets (Weapons/Necklace/Rings). 2-piece and 4-piece set bonuses. Each piece has tunable substats. | **Gear is LAST.** Inner Way breakthroughs before gear farming. |

**The #1 rule every build guide agrees on:** Inner Ways / Breakthroughs before gear. A build with mature Inner Ways and mediocre gear outperforms a build with full gear but incomplete Inner Ways.

---

## 2. All 8 Martial Art Paths

The game organizes weapon pairs into named **Martial Art Paths**. There are **8 confirmed Paths** as of Patch 1.7+:

| Path | CN Name | Role | Weapons (Primary + Secondary) | Identity |
|---|---|---|---|---|
| **Bellstrike – Splendor** | 鸣金·虹 | Melee DPS (mobility/charged) | Nameless Sword (无名剑法) + Nameless Spear (无名枪法) | High mobility, charged ranged attacks, safe & versatile. **Default recommendation for new players.** |
| **Bellstrike – Umbra** | 鸣金·影 | Melee DPS (Bleed/DoT) | Strategic Sword (积矩九剑) + Heavenquaker Spear (九曲惊神枪) | Bleed stacking, spacing control, burst-execute finishers. **Current PvP meta.** |
| **Bamboocut – Wind** | 破竹·风 | Melee DPS (glass cannon) | Infernal Twinblades (泥犁三垢) + Mortal Rope Dart (粟子游尘) | Extreme mobility, fast combos, Karmic Flame meter → CC-immune burst. Highest skill ceiling. |
| **Bamboocut – Dust** | 破竹·尘 | Ranged AoE DPS | Everspring Umbrella + Unfettered Rope Dart | AoE damage, Phantom Umbrella summons, Soulbreak debuffs, monster gathering. Added in Patch 1.4. |
| **Stonesplit – Might** | 裂石·威 | Tank | Stormbreaker Spear (八方风雷枪) + Thundercry Blade (嗟夫刀法) | Shields, damage reduction ("Roar"), AoE threat, team damage amplification via debuff. **Guild war frontline anchor.** |
| **Stonesplit – Strength** | 裂石·钧 | Melee DPS (momentum burst) | Snowparting Blade (斩雪刀法) + Phalanxbane Blade (十方破阵) | Build momentum on Snowparting → swap to Phalanxbane for heavy charge cashout + Anxi Soldier summons. Added ~Patch 1.5. |
| **Silkbind – Deluge** | 牵丝·泽 | Support / Healer | Panacea Fan (明川药典) + Soulshade Umbrella (千香引魂蛊) | Dedicated healing (Emerald Dewtouch), auto-revive, passive heal-on-swap. **Mandatory for raids.** |
| **Silkbind – Jade** | 牵丝·玉 | Ranged DPS | Inkwell Fan (青山执笔) + Vernal Umbrella / Ninefold Umbrella (九重春色) | Ranged attacks, airborne combos, Blossom resource mechanic, crowd control. |

### Path Attribute Attacks (Gear Attunement)

Every piece of gear can roll a **Path-specific Attribute Attack** substat. These are bonus damage multipliers that **only activate for weapons belonging to that Path family**:

| Attribute Attack Substat | Which Paths Benefit | What It Does |
|---|---|---|
| **Bellstrike Attack** | Bellstrike–Splendor, Bellstrike–Umbra | Bonus damage on all Bellstrike weapon skills |
| **Bamboocut Attack** | Bamboocut–Wind, Bamboocut–Dust | Bonus damage on all Bamboocut weapon skills |
| **Stonesplit Attack** | Stonesplit–Might, Stonesplit–Strength | Bonus damage on all Stonesplit weapon skills |
| **Silkbind Attack** | Silkbind–Deluge, Silkbind–Jade | Bonus damage on all Silkbind weapon skills / healing |

**Critical rule:** When tuning gear, **only roll the Attribute Attack that matches YOUR Path.** Stacking a mismatched Attribute Attack (e.g., Bamboocut Attack on a Stonesplit tank build) does nothing.

**Arsenal Path (Level 51+):** At Level 51, you unlock the Arsenal system. You must **set your Arsenal Path** to match your weapon pair — this grants a significant passive bonus to your Path-specific Attribute Attack. Check: Main Menu → Develop → Arsenal.

---

## 3. Complete Weapon Database

**8 weapon types, ~16 Martial Arts** (count has grown with patches adding Heng Blade and new umbrella/rope dart variants).

| Weapon (EN) | Chinese Name (CN) | Weapon Type | Path | Role | PvE Tier | PvP Tier | Difficulty |
|---|---|---|---|---|---|---|---|
| **Nameless Sword** | 无名剑法 | Sword | Bellstrike–Splendor | Balanced melee/ranged hybrid, mobile | A | A | Low–Med |
| **Strategic Sword** | 积矩九剑 | Sword | Bellstrike–Umbra | Spacing / bleed-stacker, burst finisher | A | S | High |
| **Nameless Spear** | 无名枪法 | Spear | Bellstrike–Splendor | Reach, poke, guard-break | A | A | Low |
| **Heavenquaker Spear** | 九曲惊神枪 | Spear | Bellstrike–Umbra | Combo meter, AoE sweep, buff scaling | A | B+ | Medium |
| **Stormbreaker Spear** | 八方风雷枪 | Spear | Stonesplit–Might | Tank: shields, AoE threat, Roar DR | B (tank) | B (tank) | Medium |
| **Thundercry Blade** | 嗟夫刀法 | Mo Blade | Stonesplit–Might | Tank/bruiser: enemy DMG-taken debuff | B (tank) | B+ | Medium |
| **Snowparting Blade** | 斩雪刀法 | Heng Blade | Stonesplit–Strength | Mobile melee DPS, counter-attacks, Blade Momentum | S | A+ | Med–High |
| **Phalanxbane Blade** | 十方破阵 | Mo Blade | Stonesplit–Strength | Heavy charge burst, Anxi Soldier summon | A+ | A | Med–High |
| **Infernal Twinblades** | 泥犁三垢 | Dual Blades | Bamboocut–Wind | Glass-cannon: Karmic Flame meter, CC immunity burst | S | S | Very High |
| **Mortal Rope Dart** | 粟子游尘 | Rope Dart | Bamboocut–Wind | Range + control, companion summon, immobilize | A | S | High |
| **Unfettered Rope Dart** | ⚪ | Rope Dart | Bamboocut–Dust | Debuffs (Soulbreak/Soulbound), mobility | A | B+ | Med–High |
| **Everspring Umbrella** | ⚪ | Umbrella | Bamboocut–Dust | AoE, Phantom Umbrella summon, enemy resist reduction | A | B+ | Med–High |
| **Vernal Umbrella (Ninefold)** | 九重春色 | Umbrella | Silkbind–Jade | Ranged CC, Blossom resource, airborne combos | B+ | B | Medium |
| **Soulshade Umbrella** | 千香引魂蛊 | Umbrella | Silkbind–Deluge | Support: passive party healing on swap, tracking heals | B | C | Low–Med |
| **Panacea Fan** | 明川药典 | Fan | Silkbind–Deluge | Dedicated healer: Emerald Dewtouch, auto-revive | C (solo) | C | Low–Med |
| **Inkwell Fan** | 青山执笔 | Fan | Silkbind–Jade | Ranged wind-blast DPS, juggle/launch | C+ | C+ | Medium |

**Notes:**
- **Free starter weapons:** Nameless Sword + Nameless Spear are given at game start and remain competitive into endgame. Recommend these for every new guild member.
- Tiers are approximate community consensus as of Patch ~1.7. Meta shifts every major patch — re-verify after updates.
- Heng Blade (横刀/唐横刀) was added in ~Patch 1.5 as a new weapon type, bringing the total weapon types from 7 to 8.

---

## 4. Combat Stats & the Damage Pipeline

**This is the most important section for gear tuning.** Understanding how damage is calculated tells you exactly which stats to chase and which to ignore.

### 4.1 Primary Attributes

| Attribute | What It Raises | Priority For |
|---|---|---|
| **Power** | Physical Attack | All builds — universal base damage scaling |
| **Agility** | Critical Rate + Minimum Physical Attack (raises damage floor) | Crit-focused builds (sustained DPS, consistent hits) |
| **Momentum** | Affinity Rate + Maximum Physical Attack (raises damage ceiling) | Affinity-focused builds (high-frequency, burst-oriented) |
| **Body** | Max HP | Tanks, survivability |
| **Defense** | Physical Defense + Max HP | Tanks |

### 4.2 The Hit-Resolution Pipeline

When you attack, the game resolves damage in this specific order:

```
Attack Rolled → Precision Check → Hit Type Determined → Damage Calculated
```

**Step 1 — Precision Check:**
- Game checks your **Precision Rate**.
- ✅ **Precision succeeds** → hit can roll Critical OR Affinity OR Normal.
- ❌ **Precision fails** → hit CANNOT crit. Can still roll Affinity (if successful), or downgrades to **Abrasion** (weak hit).

**Step 2 — Hit Type Resolution:**

| Hit Type | How It's Triggered | Damage Calculation | Color in Game |
|---|---|---|---|
| **Normal** | Precision succeeds, neither Crit nor Affinity triggers | Random roll between Min–Max Attack | White |
| **Critical** | Precision succeeds, Crit Rate roll succeeds | Rolled damage × Critical Damage multiplier | Orange/Yellow |
| **Affinity** | Affinity Rate roll succeeds | Uses your **Max Attack** (ignores Min Attack) + Affinity DMG Bonus (~20% base) | Purple |
| **Crit + Affinity** | Both rolls succeed (under standard conditions, standard combat hits do not double-dip; special buffs/talents may allow it) | Standard hits roll separately; Affinity takes priority (see §4.3) | Purple (takes precedence) |
| **Abrasion** | Precision fails AND Affinity fails | ~50% of Min Attack (very weak) | Grey |

### 4.3 Critical Interaction: Crit vs. Affinity Squeeze

Because standard damage rolls calculate Critical Hits and Affinity Hits as mutually exclusive, **Affinity takes priority and squeezes out Critical Hits** if they overflow. The exact mathematical calculation is:

- **If Crit + Affinity ≤ 100%:**
  \[\text{Actual Affinity} = \text{Affinity Rate}\]
  \[\text{Actual Crit} = \text{Precision} \times \text{Crit Rate}\]
- **If Crit + Affinity > 100%:**
  \[\text{Actual Affinity} = \text{Affinity Rate}\]
  \[\text{Actual Crit} = \text{Precision} \times (1 - \text{Affinity Rate})\]

**Pro-Gamer Rule:** Stacking both blindly causes your Critical Rate investment to be heavily diluted by your Affinity Rate.
- For **Affinity-heavy builds** (fast weapon pairs), focus heavily on Momentum and Max Attack, leaving Crit Rate low or at baseline. Min Attack is a dead stat.
- For **Crit-heavy builds**, maintain a strict **1:2 ratio** between Crit Rate and Crit Damage (e.g., 50% Crit Rate to 200% Crit Damage) and keep Precision at 100%.

### 4.4 Secondary Combat Stats

| Stat | What It Does | Notes |
|---|---|---|
| **Precision Rate** | Gates access to Crit hits; without it, you eat Abrasion constantly | **#1 priority for ALL DPS builds — aim for 100% (yellow cap)** |
| **Critical Rate** | Chance of a Precision hit becoming a Crit | Target: **45–60%** for Crit builds (maintain 1:2 ratio with Crit DMG) |
| **Critical Damage** | Multiplier applied to Crit hits | Target: **200–250%** (ideal ratio is 1:2 with Crit Rate) |
| **Affinity Rate** | Chance of triggering an Affinity hit (ignores Min Attack, uses Max) | Target: **33–40%** for Affinity/DoT builds |
| **Direct Critical Rate** | Flat bonus to Crit Rate (bypasses some scaling) | Very valuable substat — always keep |
| **Direct Affinity Rate** | Flat bonus to Affinity Rate | Very valuable for fast-hit weapons |
| **Affinity Damage Bonus** | Extra % damage on Affinity hits | High priority for Affinity builds |
| **Penetration** | Ignores/reduces enemy resistance | Target: **500–1000** (highly valued in PvE and PvP) |
| **Abrasion Conversion Rate** | Chance to upgrade an Abrasion hit → Normal hit | Safety net; low priority if Precision is already high |
| **Min Physical Attack** | Floor of your damage range | **A dead stat on Affinity builds** (Affinity ignores Min) |
| **Max Physical Attack** | Ceiling of your damage range; used by ALL Affinity hits | **High priority on every DPS build; prioritize generic Max Attack over path-specific** |
| **Damage Bonus (flat)** | Applies to every hit type, including Affinity | Universal multiplier — always good |
| **Physical Defense** | Reduces incoming Physical damage | Tank priority |
| **Max HP** | Total health pool | Tank priority |
| **Healing Power / Bonus** | Increases healing output | Healer priority |

---

## 5. Gear Attunement & Tuning — The Stat Bible

This section tells you **exactly what to tune on your gear** for each Path, broken down by content type.

### 5.1 How Gear Tuning Works

- Gear Tuning unlocks at **Level 41+**.
- Each gear piece has tunable substats you can re-roll.
- At **Level 91+**, a **Re-attuning Guarantee System** lets you select your desired stat type after enough re-rolls.
- You can equip **one 4-piece Weapon/Accessory set + one 4-piece Armor set** simultaneously.
- **Path Attribute Attacks** (Bellstrike/Bamboocut/Stonesplit/Silkbind Attack) are substats — always roll the one matching YOUR Path.

### 5.2 Universal DPS Tuning Priority (All Paths)

This is the baseline. Path-specific adjustments follow below.

| Priority | Stat | Target | Why |
|---|---|---|---|
| **1** | Precision Rate | **100% (yellow)** | Without this, you can't Crit and you eat Abrasion hits. Everything else is wasted if Precision is low. |
| **2** | Max Physical Attack (via Power/Momentum) | As high as possible | Scales every Affinity hit directly. Your damage ceiling. |
| **3** | [Your Path] Attribute Attack | As high as possible | Bonus damage on all your weapon skills. Only works for your Path. |
| **4** | Critical Rate | **45–60%** | Consistent burst. Diminishing past 60%. |
| **5** | Affinity Rate | **20–40%** | Push harder on fast-hit weapons. Watch for Crit squeeze above 60%+. |
| **6** | Critical Damage | **200–250%** | Multiplier for your Crits. |
| **7** | Penetration | **500–1000** | Matters more in PvP and vs. high-resist bosses. |
| **8** | Damage Bonus (flat) | Whatever you can get | Universal multiplier. |

**Stat to AVOID over-investing:** Minimum Physical Attack on any Affinity-leaning build.

### 5.3 Path-Specific Tuning Adjustments

#### Bellstrike – Splendor (Nameless Sword + Nameless Spear)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Max Endurance / Endurance Scaling → Sword DMG Boost → Affinity Rate 37–40% → Momentum → Precision 95%+ | Jadeware (weapon) + Formbend (armor) | Splendor converts endurance to charge burst. Sword DMG is multiplicative. Spear is secondary to raise Max Endurance. |
| **PvP** | Max Endurance → Sword DMG Boost → Precision 100% → Crit Rate 50% → Crit DMG 200%+ → Penetration 700+ | Jadeware (weapon) + Eaglerise (armor) | Burst charge timing is key. Maintain 1:2 Crit ratio. |
| **GvG** | Max Endurance → Max HP → Sword DMG Boost → Penetration 600+ → survivability secondary | Jadeware (weapon) + Eaglerise (armor) | Nameless Sword's shield ultimate is meta for frontline coordination. |

#### Bellstrike – Umbra (Strategic Sword + Heavenquaker Spear)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Precision 95%+ → Affinity Rate 33–40% → Max Physical Attack (generic) → Penetration → Bellstrike Atk | Jadeware (weapon) + Eaglerise (armor) | Bleed DoTs scale off generic Max Attack. Affinity is a major driver; ignore Min Attack (dead stat). |
| **PvP** | Precision 95%+ → Crit Rate 50% → Crit DMG 200% → Penetration 800+ → Bleed Skill DMG | Jadeware (weapon) + Eaglerise (armor) | Finishers and spacing burst. Physical Penetration helps punch through shields. |
| **GvG** | Precision 95%+ → Max HP → Penetration 700+ → Eaglerise stacks | Jadeware + Eaglerise | Strong flanker/assassin. High priority on executing healers in the backline. |

#### Bamboocut – Wind (Infernal Twinblades + Mortal Rope Dart)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Agility (cap ~200) → Crit Rate 65–80%+ → Crit DMG → Precision 100% → Bamboocut Atk | Hawkwing (weapon) + Eaglerise (armor) | High-speed multi-hit attacks. Agility scales both weapons. Run *Echoes of Oblivion* and *Breaking Point*. |
| **PvP** | Agility → Crit Rate 70%+ → Crit DMG 200%+ (1:2 ratio) → Penetration 800+ → Precision 100% | Hawkwing (weapon) + Eaglerise (armor) | Wrathful form burst needs to secure the kill within a single combo cycle. |
| **GvG** | Not recommended for frontline. If used: same as PvP with focus on evasion. | Hawkwing + Eaglerise | Elite flanker. Squishy, so rely on rope dart setup to strike from safety. |

#### Bamboocut – Dust (Everspring Umbrella + Unfettered Rope Dart)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Agility → Crit Rate 65%+ → Crit DMG (1:2 ratio) → Bamboocut Atk → Precision 95%+ | Stars Align (weapon) or Hawkwing + Rainwhisper/Eaglerise (armor) | Premier AoE path. Stack Dust Marks for Dust Explosion. Position >4m away for distance multiplier. |
| **PvP** | Agility → Crit Rate 60% → Penetration 700+ → Bamboocut Atk → Max Atk | Stars Align + Eaglerise | Soulbreak debuff amplifies ranged poke damage. |
| **GvG** | Agility → Crit Rate 60% → Bamboocut Atk → Max Atk → Pen 600 | Stars Align + Eaglerise | Excellent wave clear and AoE monster gathering in GvG lanes. |

#### Stonesplit – Might (Stormbreaker Spear + Thundercry Blade) — TANK

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Max HP → Defense → Stonesplit Atk → Precision 80%+ → Crit secondary | Formbend (weapon) + Whirlsnow (armor) | Maximize shield uptime. Stormbreaker Spear uses Taunt and Rock Stance to anchor threat. |
| **PvP** | Max HP → Defense → Penetration 500+ → Stonesplit Atk → Precision | Formbend (weapon) + Whirlsnow or Moonflare (armor) | Focus on crowd disruption and lockouts. |
| **GvG** | Max HP → Defense → Stonesplit Atk → Precision 80% | Formbend + Whirlsnow | **Frontline anchor.** Thundercry's DMG-taken debuff increases all ally damage on target. |

#### Stonesplit – Strength (Snowparting Blade + Phalanxbane Blade)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Power → Precision 100% → Crit Rate 65%+ → Crit DMG (1:2 ratio) → Stonesplit Atk | Jadeware (weapon) + Eaglerise (armor) | High-DPS melee. Phalanxbane Anxi Soldier summon scales off stats. Focus on parry/counter loops (Snowbreak Spring). |
| **PvP** | Power → Precision 100% → Crit Rate 60% → Crit DMG 200%+ → Penetration 800+ | Jadeware + Eaglerise | Snowparting deflect timing rewards reactive timing and heavy counter trades. |
| **GvG** | Power → Precision 100% → Crit 55% → Stonesplit Atk → Max HP | Jadeware + Eaglerise | Balanced frontline DPS. Swap Phalanxbane for soldiers, swap Snowparting to fight. |

#### Silkbind – Deluge (Panacea Fan + Soulshade Umbrella) — HEALER

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Healing Power/Bonus → Max HP → Defense → Silkbind Atk → Precision 80% | Rainwhisper (weapon) + Moonflare (armor) | Rainwhisper boosts healing by 10%. Moonflare provides shield when attacking in guard. |
| **PvP** | Healing Power → Max HP → Defense → Precision | Rainwhisper + Whirlsnow | Highly focused by PvP duelists. Whirlsnow is the emergency fallback. |
| **GvG** | Healing Power → Max HP → Defense → Precision 80% | Rainwhisper + Whirlsnow or Formbend | Emerald Dewtouch is the core single-target heal. Stay behind tanks. |

#### Silkbind – Jade (Inkwell Fan + Vernal Umbrella)

| Content | Stat Priority | Gear Sets | Notes |
|---|---|---|---|
| **PvE** | Precision 100% → Crit Rate 55% → Crit DMG (1:2 ratio) → Silkbind Atk → Max Atk | Hawkwing (weapon) + Eaglerise (armor) | Ranged Blossom mechanic. Vernal Umbrella rewards sustained, fast attacks. |
| **PvP** | Precision 100% → Crit Rate 60% → Crit DMG → Silkbind Atk → Pen 600 | Jadeware + Eaglerise | Keep distance and use ranged wind-blasts to launch and CC opponents. |
| **GvG** | Not recommended — other DPS/support paths outperform Jade. | — | Ranged Blossom control if forced to play. |

### 5.4 Stat Interaction Quick Reference

| If you're asking... | The answer is... |
|---|---|
| "Why is my damage low even with high Crit?" | Your Precision Rate is too low. Crits can only happen on Precision hits. |
| "Why does my Affinity-focused build feel inconsistent?" | Check if Crit + Affinity > 100%. Affinity squeezes Crit — you might be losing Crit procs. |
| "Should I stack Min Attack?" | Almost never. Once Precision is high, you never resolve at your floor. Affinity ignores Min Attack entirely. |
| "Is Penetration worth it in PvE?" | Less than PvP, but still matters vs. late-game bosses with resistance. Aim for 500+ in endgame PvE. |
| "What's the difference between Crit Rate and Direct Crit Rate?" | Direct Crit Rate is a flat additive bonus. Regular Crit Rate may have scaling/diminishing. Direct is always valuable. |
| "What's Abrasion Conversion?" | Upgrades your worst-case (Abrasion) hits back to Normal. Low priority if Precision is already high. |

---

## 6. Gear Sets Database

> **How sets work:** You equip **one 4-piece Weapon/Accessory set** and **one 4-piece Armor set** simultaneously. 2-piece bonuses activate with any 2 items from the set; 4-piece bonuses require all 4. Tier/quality of the item scales the raw bonus values.

### 6.1 Weapon & Accessory Sets (Equip 4-piece from this category)

#### **Hawkwing**
- **2-Piece Bonus:** Affinity Rate +0.1%
- **4-Piece Bonus:** When damage triggers Affinity, gain "Hawkwing": +2% Physical Attack for 5s (stacks up to 5×, max +10%).
- **Endgame Build Impact**: Massively boosts sustained physical DPS for fast-hitting, high-frequency weapons that easily proc Affinity.
- **Content Suitability & Recommendations**:
  - **PvE (SS-Tier)**: Best-in-slot (BiS) for long boss fights with *Bamboocut-Wind* (Twinblades) or *Silkbind-Jade* (Umbrella) to maintain constant +10% Attack.
  - **PvP (A-Tier)**: Good for pressure-heavy playstyles but lacks immediate burst compared to Jadeware.
  - **GvG (S-Tier)**: Excellent for lane-clearing and sustained jungle-farming.

#### **Jadeware**
- **2-Piece Bonus:** Max Physical Attack +1 (scales by tier)
- **4-Piece Bonus:** Casting a Martial Art skill triggers "Jadeware": +10% Affinity DMG; +20% Affinity DMG to targets under control (CC'd) or below 40% Qi. Lasts 12s, 30s CD.
- **Endgame Build Impact**: Provides huge burst windows, particularly when timed with crowd control effects or during execute phases.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: Exceptional for boss execute phases and burst rotations.
  - **PvP (S-Tier)**: BiS for burst-heavy duelists (such as *Bellstrike-Umbra*) who lock enemies down with CC before swapping weapons to execute.
  - **GvG (A-Tier)**: Great for quick pick-offs on isolated targets but less effective in large, chaotic group brawls.

#### **Rainwhisper**
- **2-Piece Bonus:** Max HP + (varies by tier)
- **4-Piece Bonus:** All Critical DMG and Healing +10%. Critical attacks or healing skills trigger a shield when HP is low or when specific conditions are met.
- **Endgame Build Impact**: Synergizes damage scaling with defensive shield uptime, boosting both crit multipliers and support outputs.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: Mandatory for *Silkbind-Deluge* healers to maximize group healing. Also viable for hybrid support/DPS setups.
  - **PvP (B-Tier)**: Decent for tanky setups, but usually bypassed for pure damage or dodge utility.
  - **GvG (S-Tier)**: Essential for healers standing in the backline to keep the frontline tanks alive under heavy fire.

#### **Swallowcall**
- **2-Piece Bonus:** Min Physical Attack +40
- **4-Piece Bonus:** Light Attacks deal +12% HP DMG; +10% Bamboocut DMG to targets below 40% Qi.
- **Endgame Build Impact**: Buffs basic auto-attack rotations and light combos, raising the damage floor.
- **Content Suitability & Recommendations**:
  - **PvE (B-Tier)**: Good early-game set for simple light-attack spam, but outscaled by Hawkwing in the late game.
  - **PvP (C-Tier)**: Underperforms as duelists rarely stand still to spam light auto-attacks.
  - **GvG (B-Tier)**: Niche use for quick base-objective or turret bashing where heavy skill combos are on cooldown.

#### **Stars Align**
- **2-Piece Bonus:** Increased Minimum Physical Attack.
- **4-Piece Bonus:** Hitting at least 2 enemies simultaneously, or hitting a boss/player, grants 1 stack of "Stars Align" (max 5 stacks). Each stack increases Martial Art Skill damage by 3% for 5s, with an additional bonus to targets >4m away (up to +1% at 8m). Taking damage removes 1 stack.
- **Endgame Build Impact**: Rewards ranged spacing and multi-target kiting, magnifying skill-based ranged DPS.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: BiS for ranged AoE paths like *Bamboocut-Dust* (Everspring Umbrella) to maintain maximum distance scaling.
  - **PvP (A-Tier)**: Strong for kiting playstyles, but easily countered if the opponent stays glued to you (removing stacks).
  - **GvG (S-Tier)**: Excellent for ranged damage dealers firing into large crowds from behind the frontline tanks.

#### **Mistwillow**
- **2-Piece Bonus:** Max Physical Attack +1 (scales by tier)
- **4-Piece Bonus:** Weapon Skills that hit at least 1 enemy have a 30% chance to summon a Mistwillow Phantom that deals Physical AoE damage equal to 60% of your Physical Attack over 4s. The phantom can be triggered once every 8s.
- **Endgame Build Impact**: Adds a significant passive AoE damage layer that scales with Max Attack, rewarding builds that frequently rotate Martial Art weapon skills.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: Strong for multi-target encounters and dungeon clearing. Phantom damage is reliable for sustained DPS builds.
  - **PvP (B-Tier)**: Phantom proc is unpredictable in duels; can catch opponents off-guard but is not reliable enough for competitive ranked.
  - **GvG (A-Tier)**: Excellent free AoE pressure in team fights. Pairs well with *Bamboocut-Dust* grouping tools.

---

### 6.2 Armor Sets (Equip 4-piece from this category)

#### **Eaglerise**
- **2-Piece Bonus:** Physical Defense +1 (scales by tier)
- **4-Piece Bonus:** Applying DoT (bleed/poison) or healing grants 1 "Eaglerise" stack: −1.2% DMG taken for 10s (stacks 5×). At 5 stacks: next incoming hit within 10s is reduced by 90% (halved vs. bosses). 30s CD.
- **Endgame Build Impact**: Provides unparalleled defensive scaling for DPS builds, turning DoT application into a safety net.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: Extremely useful for surviving heavy boss mechanics while keeping up DPS.
  - **PvP (SS-Tier)**: Highly dominant in duels. The 90% damage reduction on a 30s cooldown completely shuts down an opponent's burst combo window.
  - **GvG (S-Tier)**: Standard armor set for assassins and side-lane farmers.

#### **Formbend**
- **2-Piece Bonus:** Physical Defense +1 (scales by tier)
- **4-Piece Bonus:** Shield duration +2s. If Qi > 85% or you have an active Qi DMG immunity shield: −20% all HP DMG taken.
- **Endgame Build Impact**: Maximizes shield-focused builds and maintains massive damage mitigation as long as shields are managed.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: BiS for *Stonesplit-Might* raid tanks who cycle shields constantly.
  - **PvP (B-Tier)**: Strong but easily countered by players carrying shield-break skills.
  - **GvG (SS-Tier)**: Critical for frontline anchors to absorb focus fire at outposts.

#### **Whirlsnow**
- **2-Piece Bonus:** Physical Defense +1
- **4-Piece Bonus:** When you lose >40% Max HP in one hit OR HP drops below 20%: next heal within 5s restores +25% Max HP. 60s CD.
- **Endgame Build Impact**: Act as an emergency panic-button heal, preventing immediate one-shots.
- **Content Suitability & Recommendations**:
  - **PvE (S-Tier)**: Great safety net for tanks during raid progression.
  - **PvP (A-Tier)**: Excellent anti-burst insurance, giving you time to counter-attack.
  - **GvG (S-Tier)**: Ideal for frontline skirmishers and healers who might get caught out of position.

#### **Moonflare**
- **2-Piece Bonus:** Max HP + (varies by tier)
- **4-Piece Bonus:** Attacking in on-guard (block) mode: 30% chance to gain a shield (10% Max HP) for 20s, or heal 2% HP if shield already exists. 60s CD.
- **Endgame Build Impact**: Rewards block-heavy, defensive combat with passive health and shield regeneration.
- **Content Suitability & Recommendations**:
  - **PvE (A-Tier)**: Strong for soloing difficult open-world bosses or challenge trials.
  - **PvP (A-Tier)**: Favors slow, bait-and-parry playstyles.
  - **GvG (B-Tier)**: Too slow to keep up with massive group brawls, where active shields are preferred.

#### **Calmwaters**
- **2-Piece Bonus:** Physical Defense +1
- **4-Piece Bonus:** A Perfect Dodge of an enemy attack has a 50% chance of restoring 3% of your Max HP and 10 Endurance.
- **Endgame Build Impact**: Rewards high-skill movement by regenerating resources and health on active evasion.
- **Content Suitability & Recommendations**:
  - **PvE (A-Tier)**: Fun and effective for solo trials, though outclassed by Whirlsnow/Formbend for group tanks.
  - **PvP (S-Tier)**: Highly favored by high-mobility classes (*Bamboocut-Wind*) to turn defensive dodges into offensive momentum and health sustain.
  - **GvG (B-Tier)**: Hard to trigger reliably in chaotic 30v30 fights where massive AoE projectiles hit constantly.

#### **Shattered Ridge**
- **2-Piece Bonus:** Physical Defense +1 (scales by tier)
- **4-Piece Bonus:** When you perform a Perfect Deflect or Perfect Dodge, gain "Ridge Aura" for 6s: deal +18% Physical Damage and reduce incoming damage by 8%. Taking a hit while Ridge Aura is active does NOT cancel it (it expires naturally). 20s CD.
- **Endgame Build Impact**: Rewards precise reactive play with a substantial dual offense/defense window.
- **Content Suitability & Recommendations**:
  - **PvE (A-Tier)**: Very strong for solo challenge content and parry-centric builds like *Stonesplit-Strength*.
  - **PvP (SS-Tier)**: Potentially best-in-slot armor for duelist builds — the 18% damage boost on a 20s cooldown aligns perfectly with burst combo windows after a Perfect Deflect.
  - **GvG (A-Tier)**: Excellent for Bellstrike-Umbra assassins who can reliably deflect and then immediately burst a target.

#### **Beyond the Chill**
- **2-Piece Bonus:** Crit Damage +3%
- **4-Piece Bonus:** Critical hits apply "Chill" to the target, reducing their movement speed by 25% and Physical Defense by 6% for 5s. Stacks up to 2 times (max −12% Defense). 3s CD per stack.
- **Endgame Build Impact**: Converts Crit-heavy builds into a self-sufficient kite-and-debuff machine, boosting team DPS against chilled targets.
- **Content Suitability & Recommendations**:
  - **PvE (A-Tier)**: Solid on high Crit Rate builds vs. mobile bosses. Defense reduction stacks add meaningful team DPS.
  - **PvP (S-Tier)**: The Chill slow is devastating in duels — landing a Crit into Chill makes the opponent easier to hit and easier to chase.
  - **GvG (S-Tier)**: Excellent for DPS dealers targeting clustered frontlines. Defense debuff significantly amplifies team burst windows.

#### **Ivorybloom**
- **2-Piece Bonus:** Healing Power +2%
- **4-Piece Bonus:** Healing skills or Restoring Blossom triggers on an ally have a 40% chance to cascade a second bloom on a nearby (≤8m) ally, restoring 3% of their Max HP and applying a 5% Max HP shield for 8s. 12s CD.
- **Endgame Build Impact**: Multiplies the reach and efficiency of dedicated healer kits by adding a chain-heal mechanic. Fundamentally changes group heal output.
- **Content Suitability & Recommendations**:
  - **PvE (SS-Tier)**: Mandatory consideration for *Silkbind-Deluge* in raids with tightly-stacked groups. The cascade doubles effective healing per skill use.
  - **PvP (C-Tier)**: 1v1 duels rarely have a nearby ally to cascade to. Minimal impact.
  - **GvG (SS-Tier)**: Transformative for group fights. A single Restoring Blossom + Ivorybloom cascade can heal two teammates simultaneously during a team push.

---

### 6.3 Recommended Set Combinations by Role

| Role | Weapon/Accessory Set | Armor Set | Content Focus | Why |
|---|---|---|---|---|
| **Sustained DPS** | Hawkwing | Eaglerise | **PvE / GvG** | Constant attack stacking paired with high damage reduction. |
| **Burst Assassin** | Jadeware | Eaglerise | **PvP / GvG** | Massive burst execute windows with panic-button protection. |
| **Mobile Skirmisher** | Hawkwing or Stars Align | Calmwaters | **PvP Duel** | Turns evasive playstyles into health/endurance sustain. |
| **Ranged AoE DPS** | Stars Align | Eaglerise | **PvE / GvG** | Distance multiplier scaling from safety + AoE mark damage. |
| **Raid/GvG Tank** | Formbend | Whirlsnow or Formbend | **GvG / PvE** | Shield uptime extension + emergency flat heal trigger. |
| **Raid/GvG Healer** | Rainwhisper | Whirlsnow or Moonflare | **GvG / PvE** | Multiplies group healing stats + defensive self-protection. |

---

## 7. Inner Ways Reference

**37 total Inner Ways.** You equip **4 at a time.** They are categorized into **Path-Specific (Weapon Specific)** and **Universal** types. Equipping a path-specific Inner Way without its matching weapon is ineffective.

---

### 7.1 Path-Specific (Weapon-Specific) Inner Ways

#### **Bellstrike — Umbra (Strategic Sword / Heavenquaker Spear)**

##### **1. Adaptive Steel**
- **Trigger/Effect:** Restores shield and gains physical defense based on current missing health: up to +15% Physical Defense at <30% HP. If HP is >85%, grants +5% Crit Rate. When running swords/spears, it applies Bleed/defense ignore.
- **PvE/PvP/GvG:** **S-Tier in PvP** (clutch defense and trade potential); **A-Tier in GvG**; **A-Tier in PvE** (progression safety).

##### **2. Insightful Strike**
- **Trigger/Effect:** Weak point strikes have a 25% chance to bypass 100% of target defense and apply a stack of Bleed.
- **PvE/PvP/GvG:** **S-Tier in PvE** (melts high-armor raid bosses); **A-Tier in PvP** (rewards precise spacing/attacks).

##### **3. Sword Horizon**
- **Trigger/Effect:** Strategic Sword skills generate a circular zone. While inside, you gain +10% attack speed and your hits apply Weeping Blood bleed effects.
- **PvE/PvP/GvG:** **SS-Tier in PvE/GvG** (supreme group zoning and bleed stacking); **S-Tier in PvP** (excellent arena control).

##### **4. Wolfchaser's Art**
- **Trigger/Effect:** Increases raw physical attack by 10% when dealing damage to bleeding or debuffed targets.
- **PvE/PvP/GvG:** **S-Tier in PvE/PvP/GvG** (passive multiplier for Bleed-centric builds).

##### **5. Crisscrossing Swords**
- **Trigger/Effect:** Consuming 5 stacks of Bleed on a target triggers a follow-up execute slash dealing 150% of Physical Attack as instant critical damage.
- **PvE/PvP/GvG:** **SS-Tier in PvP** (signature execute-burst finisher); **S-Tier in PvE** (boss execution).

---

#### **Bellstrike — Splendor (Nameless Sword / Nameless Spear)**

##### **6. Battle Anthem**
- **Trigger/Effect:** Increases Charged Skill damage by 15% and increases Critical Damage against Bosses/Elite targets by 10%.
- **PvE/PvP/GvG:** **S-Tier in PvE** (incredible raid damage); **C-Tier in PvP** (too slow for duels); **B-Tier in GvG**.

##### **7. Mountain's Might**
- **Trigger/Effect:** Casting a Spear charged attack generates a shield equal to 12% of Max HP and increases Max Endurance by 15.
- **PvE/PvP/GvG:** **S-Tier in GvG/PvE** (frontline survival and resource pools); **A-Tier in PvP**.

##### **8. Sandswirl Tail**
- **Trigger/Effect:** Spear sweeps create a dust storm, reducing enemy accuracy and dealing minor ticking physical damage.
- **PvE/PvP/GvG:** **A-Tier in PvE/GvG** (effective mob control and lane pressure).

##### **9. Sword Morph**
- **Trigger/Effect:** Martial Art Sword skills release an extra energy wave dealing 30% of Physical Attack as damage and restoring 2 Endurance. Breakthrough: Waves pierce targets.
- **PvE/PvP/GvG:** **SS-Tier in GvG** (pierces crowded lanes); **S-Tier in PvP** (excellent ranged kiting).

##### **10. Wildfire Spark**
- **Trigger/Effect:** Spending 30 Endurance triggers an explosion dealing Fire damage and refunding 5 Endurance.
- **PvE/PvP/GvG:** **S-Tier in PvE** (constant rotation sustain); **A-Tier in PvP/GvG**.

---

#### **Bamboocut — Wind (Infernal Twinblades / Mortal Rope Dart)**

##### **11. Breaking Point**
- **Trigger/Effect:** When entering Wrathful Form, instantly gain +15% Physical Penetration and ignore 10% of Bamboocut Resistance for 8s.
- **PvE/PvP/GvG:** **S-Tier in PvP/PvE** (huge burst multiplier during your combat windows).

##### **12. Echoes of Oblivion**
- **Trigger/Effect:** Dealing Affinity DMG builds Focus. At max Focus, enter "Oblivion State": +12% Affinity Damage and +10% movement speed for 8s.
- **PvE/PvP/GvG:** **SS-Tier in PvE** (near permanent uptime on boss targets); **S-Tier in GvG** (high lane mobility).

##### **13. Riptide Reflex**
- **Trigger/Effect:** Dodging or parrying an attack instantly refunds 15% of your active cooldowns.
- **PvE/PvP/GvG:** **S-Tier in PvP** (rewards active reactive play); **A-Tier in PvE**.

##### **14. Vendetta**
- **Trigger/Effect:** Extends the duration of "Vendetta Tokens" (sustain buff) and restores "Tokens of Gratitude" (health/stamina) on hit.
- **PvE/PvP/GvG:** **S-Tier in PvP/GvG** (critical for skirmish survivability).

---

#### **Bamboocut — Dust (Everspring Umbrella / Unfettered Rope Dart)**

##### **15. Light Anew**
- **Trigger/Effect:** Summoning a Phantom Umbrella instantly blinds surrounding targets for 2s.
- **PvE/PvP/GvG:** **S-Tier in PvP** (disrupts combos); **A-Tier in GvG** (blinds incoming attackers).

##### **16. Phantom Rally**
- **Trigger/Effect:** Increases Phantom Umbrella summon damage by 20% and makes them attack 15% faster.
- **PvE/PvP/GvG:** **S-Tier in PvE** (essential scaling for pet/turret DPS).

##### **17. Song of Tang**
- **Trigger/Effect:** Increases your damage by 1.5% for every meter of distance between you and the target (max +12% at 8m).
- **PvE/PvP/GvG:** **SS-Tier in GvG/PvE** (excellent for ranged kiting from safety).

##### **18. Towline Sweep**
- **Trigger/Effect:** Rope Dart pull skills drag in up to 3 additional surrounding targets.
- **PvE/PvP/GvG:** **S-Tier in PvE/GvG** (vital tool for grouping up mobs/players).

---

#### **Silkbind — Jade (Inkwell Fan / Vernal Umbrella)**

##### **19. Blossom Barrage**
- **Trigger/Effect:** Blossom explosion triggers deal 25% increased damage and reduce target movement speed by 30% for 3s.
- **PvE/PvP/GvG:** **S-Tier in PvE/PvP** (core scaling for Jade DPS).

##### **20. Flying Gourds**
- **Trigger/Effect:** Ranged fan attacks have a chance to throw a bouncing gourd that deals minor AoE damage and applies a wind-resistance debuff.
- **PvE/PvP/GvG:** **A-Tier in GvG** (adds random poke pressure to lines).

##### **21. Star Reacher**
- **Trigger/Effect:** Aerial attacks deal +15% damage and consume 20% less Endurance.
- **PvE/PvP/GvG:** **S-Tier in PvP** (essential for airborne juggle combos).

##### **22. Thunderous Bloom**
- **Trigger/Effect:** Blossom resources build 20% faster when attacking debuffed targets.
- **PvE/PvP/GvG:** **A-Tier in PvE** (speeds up the Blossom DPS cycle).

---

#### **Silkbind — Deluge (Panacea Fan / Soulshade Umbrella)**

##### **23. Esoteric Revival**
- **Trigger/Effect:** Reduces the cooldown of your auto-revive passive by 60s and grants revived targets a 20% Max HP shield.
- **PvE/PvP/GvG:** **S-Tier in GvG/PvE** (critical safety net for raid wipe prevention).

##### **24. Mending Loom**
- **Trigger/Effect:** Healing an ally below 30% HP increases their defense by 25% for 5s.
- **PvE/PvP/GvG:** **S-Tier in GvG/PvE** (saves low-health tanks).

##### **25. Restoring Blossom**
- **Trigger/Effect:** Healing skills leave a seed on the target. After 3s, the seed blooms, restoring another 5% of their missing HP.
- **PvE/PvP/GvG:** **SS-Tier in PvE** (unmatched passive heal-over-time).

##### **26. Royal Remedy**
- **Trigger/Effect:** Increases your raw Healing Power by 15%.
- **PvE/PvP/GvG:** **SS-Tier in GvG/PvE** (mandatory flat multiplier for support roles).

---

#### **Stonesplit — Might (Thundercry Blade / Stormbreaker Spear)**

##### **27. Art of Resistance**
- **Trigger/Effect:** Increases block shield health by 30% and reduces block chip damage taken by 15%.
- **PvE/PvP/GvG:** **S-Tier in PvE/GvG** (crucial for standing frontline under heavy boss/player fire).

##### **28. Exquisite Scenery**
- **Trigger/Effect:** Taunting an enemy increases your threat generation by 50% and heals you for 3% of your Max HP.
- **PvE/PvP/GvG:** **S-Tier in PvE** (mandatory for holding boss aggro).

##### **29. Rock Solid**
- **Trigger/Effect:** While your HP is above 75%, you gain 15% knockback and stagger resistance.
- **PvE/PvP/GvG:** **S-Tier in GvG** (prevents tank disruption on objectives).

##### **30. Trapped Beast**
- **Trigger/Effect:** Taking damage equal to 20% of your Max HP within 3s triggers a roar, knocking back surrounding enemies.
- **PvE/PvP/GvG:** **S-Tier in PvP/GvG** (excellent disruption tool).

---

#### **Stonesplit — Strength (Snowparting Blade / Phalanxbane Blade)**

##### **31. Frost-Clad Night**
- **Trigger/Effect:** Perfect Deflection triggers "Frost-Clad Counter": next counter-attack deals +35% damage and inflicts Chill (slows attack/movement speed by 20% for 4s).
- **PvE/PvP/GvG:** **SS-Tier in PvP** (ruins enemy rotation speed); **S-Tier in PvE**.

##### **32. Steadfast Devotion**
- **Trigger/Effect:** Mo Blade skills summon an extra Anxi Soldier. Summoned Anxi Soldiers gain +20% HP and attack speed, and their damage counts as Stonesplit damage.
- **PvE/PvP/GvG:** **S-Tier in PvE/GvG** (excellent passive summon DPS).

##### **33. Throat-Piercing Art**
- **Trigger/Effect:** Boosts Heng Blade skill effectiveness. It can be equipped with Snowparting Blade, Thundercry Blade, Inkwell Fan, and Vernal Umbrella to add armor-piercing elements to active attacks.
- **PvE/PvP/GvG:** **S-Tier in PvE/PvP** (core hybrid damage multiplier).

##### **34. Wildfire Surge**
- **Trigger/Effect:** Blade Momentum cashout charge attacks deal 20% increased damage and apply a minor fire DoT to target.
- **PvE/PvP/GvG:** **S-Tier in PvE/GvG** (boosts the path's primary cashout skill).

---

### 7.2 Universal Inner Ways

##### **35. Bitter Seasons**
- **Trigger/Effect:** Deal ticking poison damage and reduce target physical defense by 8% upon successful parry or counter.
- **PvE/PvP/GvG:** **S-Tier in PvP** (excellent pressure and defense reduction).

##### **36. Divine Roulette**
- **Trigger/Effect:** Successful deflection grants 1 of 3 random buffs: +10% Attack, +15% Speed, or +15% Critical Damage for 6s.
- **PvE/PvP/GvG:** **S-Tier in PvP** (fun, swingy duel tool); **A-Tier in PvE**.

##### **37. Envigorated Warrior**
- **Trigger/Effect:** Increases all damage output and healing by 10%, but increases incoming damage taken by 5%.
- **PvE/PvP/GvG:** **S-Tier in PvE** (great for glass cannons/healers); **B-Tier in PvP** (risky).

##### **38. Evening Snow**
- **Trigger/Effect:** Automatically triggers a burst heal restoring 15% Max HP when falling below 60% HP in combat (120s CD).
- **PvE/PvP/GvG:** **A-Tier in PvE/PvP** (solid generic safety net).

##### **39. Fivefold Bleed**
- **Trigger/Effect:** Apply "Weeping Blood" DoT stacks; at 5 stacks, deals a burst of Piercing damage.
- **PvE/PvP/GvG:** **S-Tier in PvE/PvP** (highly synergistic for multi-hit paths).

##### **40. Fury Harvest**
- **Trigger/Effect:** Recovery actions have a 50% chance to grant 15 bonus Vitality.
- **PvE/PvP/GvG:** **A-Tier in GvG/PvE** (sustains combat skill resources).

##### **41. Heart of Fire**
- **Trigger/Effect:** Triggers 10% low-HP healing and +15% damage reduction when dropped below 30% HP.
- **PvE/PvP/GvG:** **S-Tier in PvP** (helps prevent execute-burst setups).

##### **42. Light and Shadow Alike**
- **Trigger/Effect:** Gain "Verdict" stack on hit: increases damage based on the percentage of the target's missing HP (execute scaling).
- **PvE/PvP/GvG:** **S-Tier in PvE** (excellent boss execution).

##### **43. Morale Chant**
- **Trigger/Effect:** Flat +8% Physical Attack and +8% Healing Output.
- **PvE/PvP/GvG:** **SS-Tier in PvE/PvP/GvG** (mandatory universal multiplier).

##### **44. Evasive Charge**
- **Trigger/Effect:** Perfect Dodge has a 50% chance to refund 100% of the Endurance consumed.
- **PvE/PvP/GvG:** **S-Tier in PvP** (highly useful for evasion-heavy duel styles).

##### **45. Seasonal Edge**
- **Trigger/Effect:** Using weapon skills grants a stacking 1% Attack speed buff (up to 5 stacks).
- **PvE/PvP/GvG:** **S-Tier in PvE** (great for combo weapons).

##### **46. Shadow Assault**
- **Trigger/Effect:** Increases *Touch of Death* skill range by 25% and damage by 15%; heals for 5% Max HP on successful ambush.
- **PvE/PvP/GvG:** **S-Tier in Solo Exploration/Stealth** (highly efficient map runner).

##### **47. Steadfast Stance**
- **Trigger/Effect:** Reduces poise/stagger damage taken from normal enemies by 30%.
- **PvE/PvP/GvG:** **A-Tier in PvE** (handy for clearing normal dungeons).

##### **48. Vital Leech**
- **Trigger/Effect:** Casting an Exhaustion Execution Skill restores HP equal to 8% of damage dealt.
- **PvE/PvP/GvG:** **A-Tier in PvE** (helps sustain during long dungeons).

##### **49. Wind Beneath Wings**
- **Trigger/Effect:** Reduces running/climbing stamina cost by 20% and boosts health/vitality recovery rate by 15% out of combat.
- **PvE/PvP/GvG:** **SS-Tier in Exploration/Solo** (indispensable map traversal).

---

### 7.3 Inner Way Slot Recommendations by Path (PvE Focus)

| Path | Core Inner Ways | Flex Inner Ways | Purpose / Combat Profile |
|---|---|---|---|
| **Bellstrike–Splendor** (Nameless Sword/Spear) | Sword Morph + Battle Anthem + Mountain's Might | Morale Chant / Adaptive Steel | Boss DPS burst & Endurance scaling |
| **Bellstrike–Umbra** | Crisscrossing Swords + Sword Horizon | Morale Chant + Damage Flex (e.g. Wolfchaser's Art) | Bleed uptime DPS & execute detonations |
| **Bamboocut–Wind** | Echoes of Oblivion + Breaking Point | Vendetta + Offensive General (e.g. Morale Chant) | Sustained combo DPS & Wrathful burst |
| **Bamboocut–Dust** | Song of Tang + Phantom Rally | Towline Sweep + DPS Flex (e.g. Fury Harvest) | Ranged kiting & multi-target combo uptime |
| **Stonesplit–Might** | Rock Solid + Defensive Core (e.g. Art of Resistance) | Exquisite Scenery + Aggro/Survival (e.g. Trapped Beast) | Actual tanking, shield uptime & threat control |
| **Stonesplit–Strength** | Frost-Clad Night + Throat-Piercing Art | Wildfire Surge + Damage Flex (e.g. Morale Chant) | Heavy burst DPS, parry counters & Soldier summons |
| **Silkbind–Deluge** | Royal Remedy + Restoring Blossom | Mending Loom + Support Flex (e.g. Esoteric Revival) | Dedicated healer, defense buffs & revival security |
| **Silkbind–Jade** | Blossom Barrage + Star Reacher | Thunderous Bloom + DPS Flex (e.g. Battle Anthem) | Ranged DPS, airborne combos & Blossom speed |

---

## 8. Build Cards — Per Path

### Build Card: Bellstrike–Splendor "Endurance Charger"
**Weapons:** Nameless Sword + Nameless Spear
**Role:** Endurance-based melee/ranged hybrid. Uses charged attacks to deal high burst damage.
**Inner Ways:** Sword Morph (adds ranged projectile waves), Morale Chant, Battle Anthem, Adaptive Steel
**Mystic Skills:** Cloud Steps (mobility), Flaming Meteor (safe engage), Star Shift (parry assist), Veil of Stillness (utility)
**Gear:** Jadeware + Formbend (balanced) or Jadeware + Eaglerise (more damage)
**Tune:** Max Endurance → Sword DMG Boost → Affinity Rate 37–40% → Momentum → Precision 95%+
**PvE:** A-tier — very reliable. **PvP:** A-tier — good mobility and parries. **GvG:** A+ tier (Shield ult utility is crucial).
**Rotation:** Buff Max Endurance with Spear skills, manage endurance resources to enter and stay in the charged state, swap to Nameless Sword to unleash rapid charged attacks and sword waves.
**Recommended for:** All players looking for a highly versatile, reliable build.

---

### Build Card: Bellstrike–Umbra "Bleed Executioner"
**Weapons:** Strategic Sword + Heavenquaker Spear
**Role:** Bleed DoT and execute-burst PvP/PvE specialist.
**Inner Ways:** Crisscrossing Swords (execute-burst core), Morale Chant, Vendetta, Adaptive Steel
**Mystic Skills:** Ghost Bind (lockdown), Flaming Meteor (gap-closer), Star Shift (parry), Cloud Steps
**Gear:** Jadeware + Eaglerise
**Tune:** Precision 95%+ → Affinity Rate 33–40% → Max Physical Attack (generic) → Penetration → Bellstrike Atk (Avoid Min Attack)
**PvE:** S-tier. **PvP:** S-tier (highly dominant). **GvG:** A-tier (flex assassin targeting backlines).
**Rotation:** Deploy Heavenquaker Spear combos and sweeps to quickly stack 5 Bleed debuffs, swap to Strategic Sword, and trigger *Crisscrossing Swords* or *Inner Balance Strike* to detonate the stacks for massive execute damage.
**Recommended for:** Ranked PvP players and PvE boss DPS specialists.

---

### Build Card: Bamboocut–Wind "Agility Twinblades"
**Weapons:** Infernal Twinblades + Mortal Rope Dart
**Role:** High-speed glass cannon. Relies on agility, rapid attacks, and Wrathful Form.
**Inner Ways:** Echoes of Oblivion, Breaking Point, Battle Anthem, Morale Chant
**Mystic Skills:** Ghost Bind (lockdown), Leaping Toad (repositioning), Flaming Meteor, Cloud Steps
**Gear:** Hawkwing + Eaglerise
**Tune:** Agility (cap ~200) → Crit Rate 65–80%+ → Crit DMG (1:2 ratio) → Precision 100% → Bamboocut Atk
**PvE:** S-tier (requires tight execution). **PvP:** S-tier (very high skill cap). **GvG:** B-tier (highly fragile).
**Rotation:** Set up controls using Rope Dart (and summon rodent minion for off-hand DPS), swap to Twinblades, and chain fast light attacks to build Karmic Flame. Trigger Blazing Wrath/Wrathful Form for CC immunity and huge crit multiplier loops.
**Recommended for:** Experienced players who can handle high action-per-minute (APM) execution.

---

### Build Card: Bamboocut–Dust "AoE Mark Detonator"
**Weapons:** Everspring Umbrella + Unfettered Rope Dart
**Role:** Range-flexible AoE damage dealer and monster gatherer.
**Inner Ways (Core):** Song of Tang (distance damage scaling) + Phantom Rally (Phantom Umbrella amplify)
**Inner Ways (Flex):** Towline Sweep (group pull) + Morale Chant (universal attack boost)
**Mystic Skills:** Ghost Bind (AoE lockdown), Guardian Palm (slam), Cloud Steps, Veil of Stillness
**Gear:** Stars Align (weapon) or Hawkwing + Rainwhisper/Eaglerise
**Tune:** Agility → Crit Rate 65%+ → Crit DMG (1:2 ratio) → Bamboocut Atk → Precision 95%+
**PvE:** S-tier (best dungeon clear). **PvP:** B+ tier. **GvG:** A-tier (lane clear/gatherer).
**Rotation:** Deploy Rope Dart with Towline Sweep to group enemies, maintain >4m distance to maximize Song of Tang's distance multiplier, place Phantom Umbrella summons (Phantom Rally boosts their output by 20%), and detonate Dust Marks using ranged AoE sweeps.
**Recommended for:** Farming specialists and GvG crowd control/lane runners.

---

### Build Card: Stonesplit–Might "Frontline Tank"
**Weapons:** Stormbreaker Spear + Thundercry Blade
**Role:** Raid tank and frontline lane controller. Increases team DPS.
**Inner Ways (Core):** Rock Solid (knockback/stagger resist) + Art of Resistance (block shield health +30%)
**Inner Ways (Flex):** Exquisite Scenery (taunt + self-heal) + Trapped Beast (emergency knockback AoE)
**Mystic Skills:** AoE Taunt, Star Shift (deflect), Ghost Bind (lockdown), Cloud Steps
**Gear:** Formbend + Whirlsnow
**Tune:** Max HP → Defense → Stonesplit Atk → Precision 80%+
**PvE:** S-tier (raid essential). **PvP:** B-tier. **GvG:** S-tier (team-fight anchor).
**Rotation:** Engage with Stormbreaker Spear skills to establish threat via Taunt (Exquisite Scenery heals you simultaneously), maintain shield cycling with Formbend for the −20% damage mitigation window, swap to Thundercry Blade to apply the damage-taken debuff on high-priority targets, then swap back to Spear for aggro maintenance.
**Recommended for:** Core tank players and guild organizers.

---

### Build Card: Stonesplit–Strength "Parry Brawler"
**Weapons:** Snowparting Blade + Phalanxbane Blade
**Role:** High-damage melee bruiser focusing on deflection counters and soldier summons.
**Inner Ways:** Frost-Clad Night (counter-attack scale), Steadfast Devotion, Throat-Piercing Art, Morale Chant
**Mystic Skills:** Flaming Meteor, Star Shift, Cloud Steps, Ghost Bind
**Gear:** Jadeware + Eaglerise
**Tune:** Power → Precision 100% → Crit Rate 65%+ → Crit DMG (1:2 ratio) → Stonesplit Atk
**PvE:** S-tier. **PvP:** A+ tier. **GvG:** A-tier.
**Rotation:** Open with Phalanxbane Blade to summon Anxi Soldiers and stack offensive buffs, switch to Snowparting Blade, time your deflects to activate *Snowbreak Spring* counter chains, and cash out Blade Momentum with heavy charged attacks.
**Recommended for:** Reactive duelists who excel at timing parries.

---

### Build Card: Silkbind–Deluge "Emerald Healer" *(officially 牵丝·霖, Silkbind-Lin)*
**Weapons:** Panacea Fan + Soulshade Umbrella
**Role:** Dedicated healer and survivability support.
**Inner Ways (Core):** Royal Remedy (+15% raw Healing Power) + Restoring Blossom (delayed bloom for passive HoT)
**Inner Ways (Flex):** Mending Loom (defense buff on low-HP heal) + Esoteric Revival (auto-revive cooldown reduction)
**Mystic Skills:** Cleanse, Cloud Steps, Star Shift, Veil of Stillness
**Gear:** Rainwhisper + Ivorybloom (endgame) or Moonflare / Whirlsnow (progression)
**Tune:** Healing Power → Max HP → Defense → Silkbind Atk → Precision 80%
**PvE:** Mandatory for Raids. **PvP:** C-tier solo (highly targeted). **GvG:** S-tier team requirement.
**Rotation:** Open with Soulshade Umbrella on-swap heal tick, transition to Panacea Fan, cast *Emerald Dewtouch* on the lowest-HP ally, apply Restoring Blossom seeds to the tank, and time Mending Loom to layer defense buffs when the tank dips below 30% HP. Esoteric Revival passively reduces auto-revive downtime.
**Recommended for:** Dedicated support mains.

---

### Build Card: Silkbind–Jade "Ranged Blossom DPS"
**Weapons:** Inkwell Fan + Vernal Umbrella
**Role:** Ranged DPS with crowd control and airborne juggling.
**Inner Ways:** Blossom Barrage (Blossom scaling), Echoes of Oblivion, Morale Chant, Battle Anthem
**Mystic Skills:** Cloud Steps (juggling), Soaring Spin, Star Shift, Veil of Stillness
**Gear:** Hawkwing + Eaglerise
**Tune:** Precision 100% → Crit Rate 55% → Crit DMG (1:2 ratio) → Silkbind Atk → Max Atk
**PvE:** B+ tier. **PvP:** C+ tier. **GvG:** C-tier.
**Rotation:** Stay at range, build up Blossom resources with Vernal Umbrella, trigger automatic umbrella attacks at 50 Blossom stacks, swap to Inkwell Fan to deploy wind-blasts, launch enemies, and control the battlefield.
**Recommended for:** Safety-focused, ranged players.

---

## 9. Guild War (GvG 30v30) Strategy

Guild War is a **30v30 MOBA-style** mode with **lanes, jungle farming, a Commander economy, outpost control, and a mid-game 1v1 duel.**

### 9.1 How It Works

- **Map:** 3-lane MOBA layout with jungle mobs between lanes.
- **Objectives:** Destroy enemy towers → escort payload ("Coffin Escort") → kill enemy core ("Goose").
- **Economy:** Players earn "Fun Coins" by killing mobs and controlling **Xuan Yuan Outposts**. Commander spends these on team-wide buffs (speed, damage vs. towers, damage reduction).
- **Mid-game Duel:** At 10 minutes, a **1v1 duel** triggers. Winner gets massive advantage: ~20% defense reduction on enemy Goose + significant tower damage.

### 9.2 Team Composition (30 players)

| Role | Players | Recommended Paths | Job |
|---|---|---|---|
| **Frontline Tanks** | 4–6 | Stonesplit–Might | Hold mid lane, soak focus fire, apply DMG-taken debuff for team |
| **Main DPS** | 8–10 | Bellstrike–Splendor (GvG meta), Stonesplit–Strength, Bamboocut–Wind | Push lanes, team fight damage |
| **Flex / Side Lane** | 6–8 | Bamboocut–Dust, Bellstrike–Umbra | Farm jungle mobs for economy, clear side lanes, flank |
| **Healers** | 3–4 | Silkbind–Deluge | Stay behind frontline. 1 healer per ~10 players minimum |
| **Assassins** | 2–3 | Bamboocut–Wind, Bellstrike–Umbra | Dive backline, kill healers, disrupt |
| **Commander** | 1 | Any (usually tank) | Place barricades, manage buff economy, coordinate team |
| **Duelist** | 1 | Bellstrike–Umbra or Bamboocut–Wind | Your best 1v1 player for the mid-game duel |

### 9.3 GvG Strategy Tips

1. **Economy wins games.** Control Xuan Yuan Outposts for passive income. Commander must spend Fun Coins on team buffs constantly.
2. **Jungle farm early.** Side-lane flex players should farm jungle mobs for Green Points / currency before grouping for team fights.
3. **The mid-game duel is the turning point.** Designate your best duelist and have them practice 1v1s weekly. The 20% Goose defense reduction is game-swinging.
4. **Nameless Sword is GvG meta** — its shield ultimate protects teammates and its combo-cancel burst is reliable under lag/chaos.
5. **Focus fire healers.** Assign 2–3 assassins specifically to dive the enemy backline and kill Panacea Fans.
6. **Pre-buff before the match.** Bath buffs, food, scrolls — all apply to GvG. Don't enter without them.
7. **Don't chase kills into enemy tower range.** MOBA fundamentals apply — towers hurt, overextension kills.

---

## 10. Content Quick-Reference Loadouts

### Solo Exploration
- **Weapons:** Nameless Sword + Nameless Spear (or + Soulshade Umbrella for sustain)
- **Mystic Skills:** Cloud Steps, Veil of Stillness, Touch of Death, 1 puzzle skill
- **Gear:** Whatever you have — solo exploration is forgiving
- **Priority:** Fun, mobility, stealth access for sanctums

### Boss / Raid (5+ players)
- **Composition:** 1 tank (Stonesplit–Might), 1 healer (Silkbind–Deluge), rest DPS
- **Best DPS:** Stonesplit–Strength (Snowparting + Phalanxbane), Bamboocut–Wind, Bellstrike–Umbra
- **Gear:** DPS → Hawkwing or Jadeware + Eaglerise; Tank → Formbend + Whirlsnow; Healer → Rainwhisper + Moonflare
- **Priority:** Precision 100% on all DPS, tank holds aggro, healer tracks lowest HP

### PvP Duel (Ranked)
- **Meta weapons:** Strategic Sword + Heavenquaker Spear (Bellstrike–Umbra) or Infernal Twinblades + Mortal Rope Dart (Bamboocut–Wind)
- **Gear:** Jadeware or Hawkwing + Eaglerise
- **Priority:** Precision 100% → Crit Rate 60% → Crit DMG → Penetration 800+

### Guild War (GvG 30v30)
- See §9 for full strategy
- **Priority builds:** Stonesplit–Might tanks, Bellstrike–Splendor DPS, Silkbind–Deluge healers

### New Player (Day 1)
- **Weapons:** Nameless Sword + Nameless Spear (free, genuinely strong)
- **Path:** Bellstrike–Splendor
- **Inner Ways:** 2 Sword-specific + 2 General (Morale Chant, Adaptive Steel)
- **Mystic Skills:** Cloud Steps, Veil of Stillness, Touch of Death
- **Gear:** Whatever drops — don't sweat tuning until Level 41+
- **Priority:** Pick a long-term role (Tank/Healer/DPS) by end of Week 1

---

## 11. Progression Timeline & Common Mistakes

### Day 1
- Use free starter weapons (Nameless Sword + Nameless Spear) — they are genuinely endgame-viable.
- Pick up Veil of Stillness and Touch of Death early — they gate access to Skill Theft sanctums for unlocking other weapons.
- Decide tentatively: Tank, Healer, or DPS?

### Week 1
- Commit to a main weapon pair. Begin Inner Way investment on that weapon ONLY.
- Do NOT spread Inner Way Notes across multiple weapons.
- Start collecting gear but don't over-invest in tuning — Level caps your effective Martial Art Level.

### Level 41+
- Gear Tuning unlocks. Start tuning for Precision Rate first.
- Begin targeted gear-set farming for your role.

### Level 51+
- Arsenal unlocks. **Set your Arsenal Path** to match your weapon pair immediately — free stat boost.

### Month 1+
- Reach Solo Mode Level 4+ for full Inner Ways Breakthrough system.
- Fill out your 8-slot Mystic Skill loadout deliberately.
- Begin pushing stat targets: Precision 100%, Crit 50%+, etc.

### Endgame
- Deepen Inner Way investment toward Legendary-tier passives.
- Fully tune gear per the stat priority tables in §5.
- Use seasonal Inner Way conversion tool sparingly — only for confirmed meta shifts.

### Level 91+
- Re-attuning Guarantee System unlocks — select your desired stat type after enough re-rolls.
- This is where you can precisely target your Path Attribute Attack and Direct Crit/Affinity substats.

### Upgrade Priority Order (Any Role)
1. Inner Way Breakthroughs on your main weapon
2. Gear set matched to your role (not just highest item level)
3. Stat tuning within that gear (Precision first, always)
4. Arsenal Path set correctly

### Common Mistakes
| Mistake | Why It's Bad | Fix |
|---|---|---|
| Spreading Inner Way investment across many weapons | Points don't transfer. You end up weak everywhere. | Commit to ONE main weapon pair. |
| Chasing gear before Inner Way Breakthroughs | Gear amplifies a working build — it doesn't fix a broken one. | Inner Ways first, gear second. |
| Tuning for Min Physical Attack on fast/Affinity weapons | Affinity hits use Max Attack. Min Attack is nearly wasted. | Stack Max Attack and Affinity Rate instead. |
| Stacking wrong Path Attribute Attack | Bamboocut Attack on a Stonesplit build does nothing. | Always roll YOUR Path's Attribute Attack. |
| Running all-offensive Mystic Skills with zero defense | Avoidable raid deaths from boss mechanics. | Always have at least 1 defensive/parry tool. |
| No Panacea Fan in raid squad | No substitute for dedicated healing currently exists. | 1 healer per 5+ player content, minimum. |
| Not setting Arsenal Path at Level 51+ | Free stats you're leaving on the table. | Main Menu → Develop → Arsenal. Set it immediately. |
| Ignoring Precision Rate | Low Precision = constant Abrasion (grey) hits. All your Crit/Affinity investment is wasted. | **Precision to 100% before anything else.** |
| Prioritizing small stat nodes over mechanical Breakthroughs | Unlocking mechanical additions (like ranged sword wave projectiles for Sword Morph) completely changes playstyle effectiveness. | Target and prioritize path Breakthrough nodes that unlock new mechanics before completing incremental stat nodes. |

---

## 12. Sources

This guide cross-referenced the following (accessed June 2026):

- **Fextralife Wiki** — Martial Arts, Weapons, Inner Ways, Gear Sets
- **MetaForge** — Build guides, DPS rotation breakdowns, GvG strategy
- **KeenGamer** — Attribute Attack substats, Affinity mechanics
- **BlueStacks** — Skills Guide, Paths explanation, Inner Ways
- **Steam Community Guides** — All Inner Ways (2026 Updated), damage formula breakdowns
- **Reddit (r/WhereWindsMeet)** — Stat cap discussions, gear tuning optimization, PvP meta threads
- **TheGamer** — Weapon unlock guides, Path Guide explanations, Snowparting/Phalanxbane builds
- **wherewindsmeetcalculator.com** — Damage calculator, gear set database, stat interaction formulas
- **CN Sources (燕云十六声 official, TapTap, Bilibili, 17173)** — Chinese weapon names, Path names (鸣金/破竹/裂石/牵丝), Heng Blade mechanics
- **Sportskeeda** — Gear set bonuses (Eaglerise, Formbend)
- **IndiaToday (Gaming)** — Gear set comparisons (Whirlsnow, Moonflare, Rainwhisper)
- **Games.gg** — Weapon tier lists, gear set stacking rules

**Note on source quality:** SEO/affiliate-driven sites (currency sellers, powerleveling services) were used ONLY for mechanically verifiable claims repeated across multiple independent sources. No single source was treated as sufficient on its own.

---

*End of handbook. Revisit this document after every major content patch — weapon/gear balance shifts meaningfully each patch. Check Develop → Martial Arts and Develop → Inner Ways in-game as the single source of truth for your current patch's data.*
