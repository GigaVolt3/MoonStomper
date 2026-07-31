import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, syncHUD, initIcons } from '../core.js';
import { navigate, escHtml } from '../app.js';
import { renderCampaignInsideTab } from './userChat.js';
import { renderCombatView, renderCombatResolution, renderBreakthroughResult } from './userGameCombat.js';
import { renderPuzzleView } from './userGamePuzzle.js';

var _delegationSetup = false;

/* ── Event delegation for game actions ── */
function handleGameAction(e) {
  var btn = e.target.closest('[data-game-action]');
  if (!btn) return;
  e.preventDefault();
  var action = btn.dataset.gameAction;
  var args = {};
  try { args = JSON.parse(btn.dataset.gameArgs || '{}'); } catch(_) {}
  var fn = {
    townTab: function() { window.switchTownTab(args.tab); },
    explore: function() { window.triggerExplore(args.zone); },
    hunt: function() { window.triggerHunt(); },
    breakthrough: function() { window.triggerBreakthrough(); },
    careerAlign: function() { window.triggerCareerAlign(args.path); },
    skillUpgrade: function() { window.triggerSkillUpgrade(args.key); },
    equip: function() { window.triggerEquip(args.id, args.slot); },
    unequip: function() { window.triggerUnequip(args.slot); },
    shopBuy: function() { window.triggerShopBuy(args.item); },
    craft: function() { window.triggerCraft(args.id); },
    loadLeaderboard: function() { window.loadLeaderboard(args.category); },
    renderUserGame: function() { renderUserGame(); },
    combatAction: function() { window.triggerCombatAction(args.type); },
    solvePuzzle: function() { window.triggerSolvePuzzle(args.region, args.skill); },
    fleePuzzle: function() { window.triggerFleePuzzle(); },
  }[action];
  if (fn) fn();
}

function setupGameDelegation() {
  if (_delegationSetup) return;
  _delegationSetup = true;
  $('page-content').addEventListener('click', handleGameAction);
}

async function renderUserGame() {
  setLoading();
  const data = await api('/api/user/game');
  if (!data) return;

  setupGameDelegation();

  // Store skills for combat view references
  State.playerSkills = data.skills || [];
  State.playerMaxHp = data.player ? data.player.max_hp : 100;

  // Restore persisted game tab state
  if (!State.activeTownTab) {
    State.activeTownTab = localStorage.getItem('moonstomper_game_tab') || 'campaign';
  }

  // Fetch inventory list if inventory tab is active
  if (State.activeTownTab === 'inventory' && data.exists) {
    const invData = await api('/api/user/game/inventory');
    if (invData && invData.success) {
      data.inventoryItems = invData.items || [];
    }
  }

  // 1. CHARACTER CREATION VIEW
  if (!data.exists) {
    $('page-content').innerHTML = `
      <div class="rpg-start-card">
        <div class="rpg-start-title"><i data-lucide="swords" style="vertical-align:middle;margin-right:8px;width:24px;height:24px"></i> Start Your Cultivation Journey</div>
        <p class="rpg-start-desc">Choose your path and initiate weapon to embark on a journey of martial cultivation, monster hunting, and realm breakthroughs.</p>
        
        <form id="rpg-start-form" class="rpg-start-form">
          <div class="weapon-grid">
            <label class="weapon-option active">
              <input type="radio" name="start-weapon" value="Sword" checked />
              <div class="weapon-card-content">
                <span class="weapon-card-icon"><i data-lucide="sword"></i></span>
                <span class="weapon-card-name">Sword</span>
                <span class="weapon-card-desc">Balanced offense and defense. Focuses on swift cuts and precision.</span>
              </div>
            </label>
            <label class="weapon-option">
              <input type="radio" name="start-weapon" value="Saber" />
              <div class="weapon-card-content">
                <span class="weapon-card-icon"><i data-lucide="axe"></i></span>
                <span class="weapon-card-name">Saber</span>
                <span class="weapon-card-desc">Fierce, heavy strikes. Deals massive damage at the cost of speed.</span>
              </div>
            </label>
            <label class="weapon-option">
              <input type="radio" name="start-weapon" value="Spear" />
              <div class="weapon-card-content">
                <span class="weapon-card-icon"><i data-lucide="crosshair"></i></span>
                <span class="weapon-card-name">Spear</span>
                <span class="weapon-card-desc">Long range thrusts. Pierces armor and keeps foes at bay.</span>
              </div>
            </label>
            <label class="weapon-option">
              <input type="radio" name="start-weapon" value="Staff" />
              <div class="weapon-card-content">
                <span class="weapon-card-icon"><i data-lucide="wand"></i></span>
                <span class="weapon-card-name">Staff</span>
                <span class="weapon-card-desc">Defensive blocking and sweeping strikes. Highly durable path.</span>
              </div>
            </label>
          </div>
          
          <button type="submit" class="btn btn-accent w-full mt-2" style="padding:1rem;font-size:1.1rem">
            <i data-lucide="flame" style="vertical-align:middle;margin-right:6px"></i> Form Character & Begin Journey
          </button>
        </form>
      </div>
    `;

    // Handle weapon selection visual change
    const options = document.querySelectorAll('.weapon-option');
    options.forEach(opt => {
      opt.addEventListener('click', () => {
        options.forEach(o => o.classList.remove('active'));
        opt.classList.add('active');
      });
    });

    // Submit form
    $('rpg-start-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const selected = document.querySelector('input[name="start-weapon"]:checked').value;
      const res = await api('/api/user/game/start', {
        method: 'POST',
        body: JSON.stringify({ weapon: selected })
      });
      if (res && res.success) {
        toast('Your character has been created! Welcome to MoonStomper RPG.', 'success');
        renderUserGame();
      }
    });
    return;
  }

  const p = data.player;

  // 2. ACTIVE COMBAT VIEW
  if ((p.active_state === 'combat' || data.combat) && data.combat) {
    renderCombatView(data.combat, data.skills);
    return;
  }

  // 3. ACTIVE PUZZLE VIEW
  if (p.active_state === 'puzzle') {
    renderPuzzleView(data);
    return;
  }

  // 4. TOWN VIEW
  renderTownView(data);
}

function renderTownView(data) {
  // Sync the global player HUD as well
  syncHUD();

  const activeTab = State.activeTownTab;
  const p = data.player;
  const rarityColor = { Common: 'gray', Uncommon: 'green', Rare: 'blue', Epic: 'purple', Legendary: 'yellow', Mythic: 'red', Divine: 'cyan' };

  // Calculate XP percentage
  const xpNeeded = p.level * 100;
  const xpPercent = Math.min(100, Math.floor((p.xp / xpNeeded) * 100));

  // Helper function to render a Wuxia equipment slot card
  function renderEquipSlot(slotName, label, defaultIcon) {
    const item = data.equipped.find(e => {
      if (slotName === 'primary') return p.primary_weapon_id === e.id;
      if (slotName === 'secondary') return p.secondary_weapon_id === e.id;
      if (slotName === 'ranged') return p.ranged_weapon_id === e.id;
      return e.slot === slotName;
    });

    if (item) {
      var unequipSlot = slotName === 'primary' || slotName === 'secondary' || slotName === 'ranged' ? slotName : item.slot;
      return `
        <div class="rpg-equip-slot filled rarity-${item.rarity.toLowerCase()}" data-game-action="unequip" data-game-args='{"slot":"${unequipSlot}"}' title="Equip Item: ${item.name} (Click to Unequip)">
          <span class="slot-icon">${{ weapon: '<i data-lucide="sword"></i>', armor: '<i data-lucide="shield"></i>', accessory: '<i data-lucide="gem"></i>' }[item.item_type] || '<i data-lucide="package"></i>'}</span>
          <div class="slot-details">
            <span class="slot-label">${label}</span>
            <span class="slot-item-name">${item.name}</span>
          </div>
        </div>
      `;
    } else {
      return `
        <div class="rpg-equip-slot empty">
          <span class="slot-icon">${defaultIcon}</span>
          <div class="slot-details">
            <span class="slot-label">${label}</span>
            <span class="slot-item-name text-muted">Empty</span>
          </div>
        </div>
      `;
    }
  }

  $('page-content').innerHTML = `
    <div class="rpg-grid-console">
      <!-- LEFT COLUMN: CULTIVATOR PROFILE SHEET & EQUIPPED SLOTS -->
      <div class="card wuxia-attr-card">
        <div class="rpg-header mb-2 game-divider">
          <div class="rpg-header-avatar" style="display:flex;align-items:center;justify-content:center;background:var(--bg-surface);border:1px solid var(--border-light);border-radius:50%;color:var(--accent);"><i data-lucide="user"></i></div>
          <div class="rpg-header-details">
            <div class="rpg-header-name" style="font-family: 'Cinzel', serif; font-size: 1.25rem;">${p.username}</div>
            <div class="rpg-header-realm" class="game-heading-sm" style="color: var(--accent);">${p.realm} • Level ${p.level}</div>
          </div>
        </div>

        <!-- Attribute list in grid structure -->
        <div class="wuxia-attr-grid mb-2">
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Body</span><span class="wuxia-attr-val">${p.body}</span></div>
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Power</span><span class="wuxia-attr-val">${p.power}</span></div>
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Defense</span><span class="wuxia-attr-val">${p.defense}</span></div>
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Agility</span><span class="wuxia-attr-val">${p.agility}</span></div>
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Momentum</span><span class="wuxia-attr-val">${p.momentum}</span></div>
          <div class="wuxia-attr-tag"><span class="wuxia-attr-label">Qi</span><span class="wuxia-attr-val">${p.qi}</span></div>
        </div>

        <div style="border-top: 1px dashed var(--border-light); margin-top: 1rem; padding-top: 0.75rem;">
          <div style="font-family: 'Cinzel', serif; font-size: 0.9rem; color: var(--accent); font-weight: 700; margin-bottom: 0.5rem; text-transform: uppercase;"><i data-lucide="shield" class="icon-14-mr"></i> Martial Equipment</div>
          <div class="rpg-equip-slots-container">
            ${renderEquipSlot('primary', 'Primary Weapon', '<i data-lucide="sword"></i>')}
            ${renderEquipSlot('secondary', 'Secondary Weapon', '<i data-lucide="swords"></i>')}
            ${renderEquipSlot('ranged', 'Ranged Weapon', '<i data-lucide="target"></i>')}
            ${renderEquipSlot('head', 'Headwear', '<i data-lucide="crown"></i>')}
            ${renderEquipSlot('chest', 'Armor Robe', '<i data-lucide="shirt"></i>')}
            ${renderEquipSlot('arms', 'Bracers', '<i data-lucide="hand"></i>')}
            ${renderEquipSlot('legs', 'Greaves', '<i data-lucide="footprints"></i>')}
            ${renderEquipSlot('pendant', 'Pendant', '<i data-lucide="gem"></i>')}
            ${renderEquipSlot('disc', 'Jade Disc', '<i data-lucide="disc"></i>')}
            ${renderEquipSlot('ring', 'Signet Ring', '<i data-lucide="circle"></i>')}
          </div>
        </div>

        <!-- Techniques / Skills tags -->
        <div style="border-top: 1px dashed var(--border-light); margin-top: 1.25rem; padding-top: 0.75rem;">
          <div style="font-family: 'Cinzel', serif; font-size: 0.9rem; color: var(--accent); font-weight: 700; margin-bottom: 0.5rem; text-transform: uppercase;"><i data-lucide="sparkles" class="icon-14-mr"></i> Unlocked Techniques (${data.skills.length})</div>
          <div class="rpg-skills-grid" class="flex-wrap gap-4">
            ${data.skills.length === 0 ? '<div class="text-muted p-1 text-center" style="font-size: 0.8rem; width: 100%;">No cultivation skills unlocked</div>' :
              data.skills.map(s => {
                const categoryIcon = s.category === 'taichi' ? '<i data-lucide="circle-dot"></i>' : s.category === 'meridian' ? '<i data-lucide="zap"></i>' : s.category === 'golden' ? '<i data-lucide="sun"></i>' : '<i data-lucide="star"></i>';
                return `
                  <div class="rpg-skill-tag" style="background: rgba(15,23,20,0.8); border: 1px solid var(--border-light); padding: 0.4rem 0.625rem; border-radius: var(--radius-sm); display: flex; align-items: center; gap: 0.4rem;" title="${s.category.toUpperCase()} • Tier ${s.tier} Rank ${s.rank}">
                    <span style="display:flex;align-items:center;justify-content:center;width:16px;height:16px;color:var(--accent);">${categoryIcon}</span>
                    <div class="flex-col">
                      <span style="font-size:0.75rem; font-weight:700; color:var(--text-primary);">${s.skill_name}</span>
                      <span style="font-size:0.6rem; color:var(--text-muted);">Tier ${s.tier} Rank ${s.rank}</span>
                    </div>
                  </div>
                `;
              }).join('')}
          </div>
        </div>
      </div>

      <!-- RIGHT COLUMN: ACTION TABS (Exploration, Treasury, bazaar) -->
      <div>
        <!-- Wuxia Tab Navigation -->
        <div class="rpg-wood-tabs">
          <button class="tab-btn ${activeTab === 'campaign' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"campaign"}'><i data-lucide="book-open" class="icon-14-mr"></i> Campaign</button>
          <button class="tab-btn ${activeTab === 'exploration' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"exploration"}'><i data-lucide="map" class="icon-14-mr"></i> Exploration</button>
          <button class="tab-btn ${activeTab === 'dojo' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"dojo"}'><i data-lucide="flame" class="icon-14-mr"></i> Dojo</button>
          <button class="tab-btn ${activeTab === 'inventory' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"inventory"}'><i data-lucide="briefcase" class="icon-14-mr"></i> Treasury</button>
          <button class="tab-btn ${activeTab === 'shop' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"shop"}'><i data-lucide="store" class="icon-14-mr"></i> Town Bazaar</button>
          <button class="tab-btn ${activeTab === 'skills' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"skills"}'><i data-lucide="sparkles" class="icon-14-mr"></i> Skills</button>
          <button class="tab-btn ${activeTab === 'crafting' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"crafting"}'><i data-lucide="hammer" class="icon-14-mr"></i> Crafting</button>
          <button class="tab-btn ${activeTab === 'sect' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"sect"}'><i data-lucide="landmark" class="icon-14-mr"></i> Sect</button>
          <button class="tab-btn ${activeTab === 'leaderboard' ? 'active' : ''}" data-game-action="townTab" data-game-args='{"tab":"leaderboard"}'><i data-lucide="trophy" class="icon-14-mr"></i> Leaderboard</button>
        </div>

        <!-- Tab contents -->
        ${activeTab === 'campaign' ? `
          <div id="campaign-tab-container">
            <div class="loading-spinner-wrap" style="padding: 3rem; text-align: center; font-family: 'Cinzel', serif; color: var(--accent);">
              <div class="loading-spinner" style="margin: 0 auto 1rem auto;"></div>
              <div><i data-lucide="scroll" class="icon-16-mr4"></i> Divining Story Scroll...</div>
            </div>
          </div>
        ` : activeTab === 'exploration' ? `
          <div class="card game-card-inner">
            <div class="game-heading-lg mb-2"><i data-lucide="map" class="game-icon-inline"></i> Regional Chronicles & Encounters</div>
            <p class="text-secondary mb-3" class="game-desc">Embark on expeditions across the Jianghu. Traverse nearby valleys, battle demonic creatures, or break through your cultivation limits.</p>
            
            <div class="explore-region-section">
              <!-- Qinghe Town -->
              <div class="explore-region-row">
                <div class="region-info">
                  <span class="region-emoji"><i data-lucide="home"></i></span>
                  <div>
                    <div class="region-name">Qinghe Outskirts</div>
                    <div class="region-req" style="color: var(--green);">Open • Requires Level 1+</div>
                  </div>
                </div>
                <button data-game-action="explore" data-game-args='{"zone":"Qinghe"}' class="rpg-btn-action">Explore (5 Stamina)</button>
              </div>

              <!-- Kaifeng Outskirts -->
              <div class="explore-region-row ${p.level < 25 ? 'locked' : ''}">
                <div class="region-info">
                  <span class="region-emoji"><i data-lucide="castle"></i></span>
                  <div>
                    <div class="region-name">Kaifeng Outskirts</div>
                    <div class="region-req">${p.level < 25 ? '<i data-lucide="lock" class="icon-12"></i> Requires Level 25+' : '<span style="color: var(--green);">Open • Requires Level 25+</span>'}</div>
                  </div>
                </div>
                <button data-game-action="explore" data-game-args='{"zone":"Kaifeng"}' class="rpg-btn-action" ${p.level < 25 ? 'disabled' : ''}>Explore (8 Stamina)</button>
              </div>
            </div>

            <div class="explore-divider"></div>

            <!-- Elite Hunt -->
            <div class="hunt-elite-section">
              <div class="game-heading-md">👹 Beast Den Hunts</div>
              <p class="text-secondary mb-3" class="game-desc">Venture into dangerous territories to track down elite monsters. Yields superior materials and high rarity equipment drops.</p>
              <div class="explore-region-row ${p.level < 10 ? 'locked' : ''}">
                <div class="region-info">
                  <span class="region-emoji">💀</span>
                  <div>
                    <div class="region-name">Hunt Elite Beast</div>
                    <div class="region-req">${p.level < 10 ? '🔒 Requires Level 10+' : '<span style="color: var(--yellow);">Challenging combat encounter</span>'}</div>
                  </div>
                </div>
                <button id="hunt-elite-btn" data-game-action="hunt" class="rpg-btn-action" style="border-color: var(--red); color: var(--red);" ${p.level < 10 ? 'disabled' : ''}>Hunt Elite</button>
              </div>
            </div>

            <div class="explore-divider"></div>

            <!-- Stage Breakthrough Boss -->
            <div class="breakthrough-section">
              <div class="game-heading-md">⚡ Stage Breakthrough Trial</div>
              <p class="text-secondary mb-3" class="game-desc">Break through your meridian gates! Challenge the Guardian Spirit of your current realm to advance your cultivation boundaries and level further.</p>
              <button id="breakthrough-btn" data-game-action="breakthrough" class="btn btn-accent w-full" style="padding: 0.85rem; font-family: 'Cinzel', serif; font-size: 1rem; font-weight: 800; letter-spacing: 0.5px;">
                🔥 Challenge Stage Breakthrough Boss
              </button>
            </div>

            <!-- World Boss Status -->
            <div class="explore-divider"></div>
            <div style="padding: 0.5rem 0;">
              <div class="game-heading-md" style="color: var(--red);">👺 World Boss: Coffin Keeper Lord</div>
              <p class="text-secondary mb-2" class="game-desc">A colossal demon patrols the outskirts. Coordinate with guildmates in Discord using <code>/raid</code> or <code>/boss</code> to challenge it!</p>
              <div style="display: flex; gap: 0.75rem; font-size: 0.8rem; color: var(--text-secondary);">
                <span>Level: <strong style="color: var(--red);">50</strong></span>
                <span>HP: <strong style="color: var(--red);">2500</strong></span>
                <span>ATK: <strong>90</strong> | DEF: <strong>30</strong></span>
              </div>
            </div>
          </div>
        ` : activeTab === 'dojo' ? `
          <div class="card dojo-panel game-card-inner">
            <!-- Career Section -->
            <div class="game-heading-lg mb-3">
              <i data-lucide="user-check" class="game-icon-inline"></i>Career Path
            </div>
            <p class="text-secondary mb-3" style="font-size:0.85rem; line-height:1.5;">Choose your cultivation vocation. Scholars debate through intellect; Healers mend through ancient remedies. Your career unlocks unique abilities.</p>
            <div class="dojo-career-grid">
              <div class="dojo-career-card ${p.career === 'Scholar' ? 'career-active' : ''}">
                <div class="career-icon"><i data-lucide="book" style="width:28px;height:28px;"></i></div>
                <div class="career-name">Scholar</div>
                <div class="career-desc">Master of rhetoric and debate. Wields words as weapons — Nagging, Ranting, Rebuttal.</div>
                <button data-game-action="careerAlign" data-game-args='{"path":"Scholar"}' class="btn btn-primary btn-sm mt-2 w-full" ${p.career === 'Scholar' ? 'disabled' : ''}>${p.career === 'Scholar' ? '✓ Active Path' : 'Align Path'}</button>
              </div>
              <div class="dojo-career-card ${p.career === 'Healer' ? 'career-active' : ''}">
                <div class="career-icon"><i data-lucide="heart-pulse" style="width:28px;height:28px;"></i></div>
                <div class="career-name">Healer</div>
                <div class="career-desc">Warden of life energy. Diagnoses ailments and applies traditional remedies with precise care.</div>
                <button data-game-action="careerAlign" data-game-args='{"path":"Healer"}' class="btn btn-success btn-sm mt-2 w-full" ${p.career === 'Healer' ? 'disabled' : ''}>${p.career === 'Healer' ? '✓ Active Path' : 'Align Path'}</button>
              </div>
            </div>

            <div class="explore-divider" style="margin:1rem 0;"></div>

            <!-- Mystic Skills Section -->
            <div class="game-heading-lg mb-3">
              <i data-lucide="zap" class="game-icon-inline"></i>Mystic Arts Repository
            </div>
            <p class="text-secondary mb-3" style="font-size:0.85rem; line-height:1.5;">Master the six fundamental arts of cultivation. Each art has infinite tiers — spend coins to unlock and level up your techniques.</p>

            <div class="dojo-skills-grid">
              ${data.mysticSkillsData ? Object.entries(data.mysticSkillsData).map(([key, skill]) => {
                const rankLabel = skill.currentRank === 0 ? '<span class="badge" style="background:rgba(100,100,100,0.3);color:var(--text-muted);font-size:0.7rem;">Not Learned</span>' : `<span class="badge" style="background:var(--accent-glow);color:var(--accent);font-size:0.7rem;">Tier ${skill.currentTier} · Rank ${skill.currentRank}</span>`;
                const costText = `${skill.upgradeCost.gold} Coins`;
                const canAfford = p.gold >= skill.upgradeCost.gold;
                const catIcon = skill.category === 'Support' ? 'shield' : skill.category === 'General' ? 'move' : 'puzzle';
                return `
                  <div class="dojo-skill-card ${skill.currentRank > 0 ? 'skill-learned' : ''}">
                    <div class="dojo-skill-header">
                      <i data-lucide="${catIcon}" style="width:20px;height:20px;color:var(--accent);"></i>
                      <div>
                        <div class="dojo-skill-name">${key}</div>
                        <div class="dojo-skill-category" style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase;">${skill.category}</div>
                      </div>
                      ${rankLabel}
                    </div>
                    <div class="dojo-skill-desc">${skill.description}</div>
                    <div class="dojo-skill-footer">
                      <span class="dojo-skill-cost"><i data-lucide="coins" class="icon-12"></i> ${costText}</span>
                      <button data-game-action="skillUpgrade" data-game-args='{"key":"${key}"}' class="btn btn-primary btn-sm" ${!canAfford ? 'disabled title="Insufficient coins"' : ''}>
                        ${skill.currentRank === 0 ? '📖 Learn' : '⬆ Upgrade'}
                      </button>
                    </div>
                  </div>
                `;
              }).join('') : '<div class="text-muted p-4 text-center">Skills data unavailable.</div>'}
            </div>
          </div>
        ` : activeTab === 'inventory' ? `
          <div class="card game-card-inner">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.25rem;">
              <div style="font-family: 'Cinzel', serif; font-size: 1.15rem; color: var(--accent); font-weight: 700;">🎒 Treasury Inventory</div>
              <span class="badge badge-purple" style="font-size:.75rem; padding:.2rem .5rem">${(data.inventoryItems || []).length} items</span>
            </div>
            <p class="text-secondary mb-3" class="game-desc">Equip weapons and accessories to increase your stats, or use consumables to recover vitality.</p>
            
            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(180px, 1fr)); gap:0.75rem; max-height:450px; overflow-y:auto; padding-right:.25rem">
              ${(data.inventoryItems || []).length === 0 ? `
                <div class="text-muted p-4 text-center" style="grid-column:1/-1; font-size:0.85rem;">Your inventory is empty. Complete regional explorations or trade with town merchants!</div>
              ` : (data.inventoryItems || []).map(item => {
                const isEquipped = data.equipped.some(e => e.id === item.id);
                let actionsHtml = '';
                if (item.item_type === 'weapon') {
                  if (isEquipped) {
                    const slot = p.primary_weapon_id === item.id ? 'primary' : 'secondary';
                    actionsHtml = `<button data-game-action="unequip" data-game-args='{"slot":"${slot}"}' class="btn btn-danger btn-sm w-full">Unequip</button>`;
                  } else {
                    actionsHtml = `
                      <div class="item-equip-actions">
                        <button data-game-action="equip" data-game-args='{"id":"${item.id}","slot":"primary"}' class="btn btn-success btn-sm">Main</button>
                        <button data-game-action="equip" data-game-args='{"id":"${item.id}","slot":"secondary"}' class="btn btn-secondary btn-sm">Sub</button>
                      </div>
                    `;
                  }
                } else if (['armor', 'accessory'].includes(item.item_type)) {
                  if (isEquipped) {
                    actionsHtml = `<button data-game-action="unequip" data-game-args='{"slot":"${item.slot}"}' class="btn btn-danger btn-sm w-full">Unequip</button>`;
                  } else {
                    actionsHtml = `<button data-game-action="equip" data-game-args='{"id":"${item.id}","slot":"${item.slot}"}' class="btn btn-success btn-sm w-full">Equip</button>`;
                  }
                } else {
                  actionsHtml = `<span class="text-muted" style="font-size:0.75rem">Material Component</span>`;
                }

                return `
                  <div class="inventory-item-card rarity-${item.rarity.toLowerCase()}">
                    <div class="inventory-item-header">
                      <span class="item-icon" style="color:var(--accent);">${item.item_type === 'weapon' ? '<i data-lucide="sword"></i>' : item.item_type === 'armor' ? '<i data-lucide="shield"></i>' : item.item_type === 'accessory' ? '<i data-lucide="gem"></i>' : '<i data-lucide="flask-conical"></i>'}</span>
                      <span class="item-qty">x${item.quantity || 1}</span>
                    </div>
                    <div class="inventory-item-body">
                      <div class="item-name">${item.name}</div>
                      <div class="item-rarity-type">${item.rarity} · ${item.item_type}</div>
                      <div class="item-desc" title="${item.description || 'No description'}">${item.description || 'No description'}</div>
                    </div>
                    <div class="inventory-item-footer mt-2">
                      ${actionsHtml}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : activeTab === 'shop' ? `
          <div class="card game-card-inner">
            <div class="game-heading-lg mb-2"><i data-lucide="store" class="game-icon-inline"></i> Town Merchant Shop</div>
            <p class="text-secondary mb-3" class="game-desc">Trade gold coins with local wandering merchants for elixirs and enhancement raw materials.</p>
            
            <div class="flex-col gap-6">
              <!-- Potion -->
              <div class="shop-item-card" style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); border-radius:var(--radius-sm); padding:0.75rem; display:flex; justify-content:space-between; align-items:center;">
                <div class="shop-item-meta" class="items-center gap-6">
                  <div class="shop-item-icon uncommon" style="font-size:1.8rem; background:rgba(46,125,50,0.1); border:1px solid #2e7d32; border-radius:50%; width:42px; height:42px; display:flex; justify-content:center; align-items:center;"><i data-lucide="flask-conical" style="color:#4caf50;"></i></div>
                  <div>
                    <div class="shop-item-name" style="font-weight:700; color:var(--text-primary); font-size:0.9rem;">Panacea Potion</div>
                    <div class="shop-item-desc" style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">Restores 100 Health Points instantly in battle.</div>
                  </div>
                </div>
                <div class="shop-item-buy" style="display:flex; flex-direction:column; align-items:flex-end; gap:0.4rem;">
                  <div class="shop-item-cost" class="shop-cost"><i data-lucide="coins" class="icon-14-mr"></i> 100 Coins</div>
                  <button data-game-action="shopBuy" data-game-args='{"item":"potion"}' class="btn btn-primary btn-sm" ${p.gold < 100 ? 'disabled' : ''}>Purchase</button>
                </div>
              </div>
              
              <!-- Attunement Stone -->
              <div class="shop-item-card" style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); border-radius:var(--radius-sm); padding:0.75rem; display:flex; justify-content:space-between; align-items:center;">
                <div class="shop-item-meta" class="items-center gap-6">
                  <div class="shop-item-icon rare" style="font-size:1.8rem; background:rgba(25,118,210,0.1); border:1px solid #1976d2; border-radius:50%; width:42px; height:42px; display:flex; justify-content:center; align-items:center;"><i data-lucide="diamond" style="color:#2196f3;"></i></div>
                  <div>
                    <div class="shop-item-name" style="font-weight:700; color:var(--text-primary); font-size:0.9rem;">Attunement Stone</div>
                    <div class="shop-item-desc" style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">Used to tune stat attributes and refine properties.</div>
                  </div>
                </div>
                <div class="shop-item-buy" style="display:flex; flex-direction:column; align-items:flex-end; gap:0.4rem;">
                  <div class="shop-item-cost" class="shop-cost"><i data-lucide="coins" class="icon-14-mr"></i> 250 Coins</div>
                  <button data-game-action="shopBuy" data-game-args='{"item":"stone"}' class="btn btn-primary btn-sm" ${p.gold < 250 ? 'disabled' : ''}>Purchase</button>
                </div>
              </div>

              <!-- Ebon Iron -->
              <div class="shop-item-card" style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); border-radius:var(--radius-sm); padding:0.75rem; display:flex; justify-content:space-between; align-items:center;">
                <div class="shop-item-meta" class="items-center gap-6">
                  <div class="shop-item-icon rare" style="font-size:1.8rem; background:rgba(123,31,162,0.1); border:1px solid #7b1fa2; border-radius:50%; width:42px; height:42px; display:flex; justify-content:center; align-items:center;"><i data-lucide="box" style="color:#9c27b0;"></i></div>
                  <div>
                    <div class="shop-item-name" style="font-weight:700; color:var(--text-primary); font-size:0.9rem;">Ebon Iron</div>
                    <div class="shop-item-desc" style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">Rare mineral element used to upgrade martial skills.</div>
                  </div>
                </div>
                <div class="shop-item-buy" style="display:flex; flex-direction:column; align-items:flex-end; gap:0.4rem;">
                  <div class="shop-item-cost" class="shop-cost"><i data-lucide="coins" class="icon-14-mr"></i> 400 Coins</div>
                  <button data-game-action="shopBuy" data-game-args='{"item":"iron"}' class="btn btn-primary btn-sm" ${p.gold < 400 ? 'disabled' : ''}>Purchase</button>
                </div>
              </div>
            </div>
          </div>
        ` : activeTab === 'skills' ? renderGameSkillsHTML(data)
          : activeTab === 'crafting' ? renderGameCraftingHTML(data)
          : activeTab === 'sect' ? renderGameSectHTML(data)
          : activeTab === 'leaderboard' ? renderGameLeaderboardHTML()
          : ''}
      </div>
    </div>
  `;

  if (activeTab === 'campaign') {
    renderCampaignInsideTab();
  } else {
    initIcons();
  }
}

function renderGameLeaderboardHTML() {
  return `
    <div class="card game-card-inner">
      <div class="game-heading-lg mb-3">
        <i data-lucide="trophy" class="game-icon-inline"></i> Jianghu Rankings
      </div>
      <p class="text-secondary mb-3" style="font-size:0.85rem;">See how you stack up against fellow cultivators.</p>
      
      <div style="display: flex; gap: 0.5rem; margin-bottom: 1rem;">
        <button class="btn btn-sm btn-primary" data-game-action="loadLeaderboard" data-game-args='{"category":"level"}' id="lb-level-btn">🥋 Cultivation</button>
        <button class="btn btn-sm btn-secondary" data-game-action="loadLeaderboard" data-game-args='{"category":"wealth"}' id="lb-wealth-btn">🪙 Wealth</button>
        <button class="btn btn-sm btn-secondary" data-game-action="loadLeaderboard" data-game-args='{"category":"slayer"}' id="lb-slayer-btn">👹 Slayer</button>
      </div>
      
      <div id="leaderboard-content">
        <div class="loading-spinner-wrap" style="padding: 1rem; text-align: center;">
          <div class="loading-spinner" style="margin: 0 auto 0.5rem auto;"></div>
          <p class="text-secondary" style="font-size: 0.8rem;">Loading rankings...</p>
        </div>
      </div>
    </div>
  `;
}

window.loadLeaderboard = async function(category) {
  const container = $('leaderboard-content');
  if (!container) return;
  
  document.querySelectorAll('#lb-level-btn,#lb-wealth-btn,#lb-slayer-btn').forEach(b => {
    b.className = 'btn btn-sm btn-secondary';
  });
  const activeBtn = $(`lb-${category}-btn`);
  if (activeBtn) activeBtn.className = 'btn btn-sm btn-primary';
  
  container.innerHTML = '<div class="loading-spinner-wrap" style="padding:1rem;text-align:center;"><div class="loading-spinner" style="margin:auto"></div></div>';
  
  const data = await api('/api/user/game/leaderboard?type=' + encodeURIComponent(category));
  if (!data || !data.leaderboard || data.leaderboard.length === 0) {
    container.innerHTML = '<p class="text-secondary" style="text-align:center;padding:1rem;">No rankings available yet. Be the first!</p>';
    return;
  }
  
  const medals = ['🥇','🥈','🥉'];
  const rows = data.leaderboard.map(function(r, i) {
    const medal = medals[i] || ('#' + (i+1));
    var value = '';
    if (category === 'level') value = 'Lv. ' + r.level + ' — ' + r.realm;
    else if (category === 'wealth') value = '🪙 ' + (r.gold ? r.gold.toLocaleString() : '0');
    else if (category === 'slayer') value = '⚔️ ' + r.boss_kills + ' kills';
    return '<tr><td class="leaderboard-rank">' + medal + '</td><td class="leaderboard-name"><strong>' + r.username + '</strong></td><td class="leaderboard-value">' + value + '</td></tr>';
  }).join('');
  
  container.innerHTML = '<table class="leaderboard-table"><tbody>' + rows + '</tbody></table>';
  initIcons();
};

function renderGameSectHTML(data) {
  const p = data.player;
  const inSect = p.sect && p.sect !== 'Sectless';
  
  return `
    <div class="card game-card-inner">
      <div class="game-heading-lg mb-2"><i data-lucide="landmark" class="game-icon-inline"></i> Sect Affiliation</div>
      
      ${inSect ? `
        <div style="text-align:center; padding: 2rem;">
          <div style="font-size: 3rem; color: var(--accent); margin-bottom: 1rem;">🏛️</div>
          <div style="font-family: 'Cinzel', serif; font-size: 1.5rem; color: var(--text-primary); font-weight: 700;">${p.sect}</div>
          <div class="text-secondary mt-1" style="font-size: 0.9rem;">You are a disciple of this martial sect.</div>
          <p class="text-secondary mt-2" style="font-size: 0.8rem; font-style: italic;">Sect features (Joining/Leaving/Contributing) are currently managed via Discord commands (/sect).</p>
        </div>
      ` : `
        <div style="text-align:center; padding: 2rem;">
          <div style="font-size: 3rem; opacity: 0.5; margin-bottom: 1rem;">🏚️</div>
          <div style="font-family: 'Cinzel', serif; font-size: 1.5rem; color: var(--text-muted); font-weight: 700;">Sectless Rogue</div>
          <div class="text-secondary mt-1" style="font-size: 0.9rem;">You wander the Jianghu without the backing of a major faction.</div>
          <p class="text-secondary mt-2" style="font-size: 0.8rem; font-style: italic;">Use Discord commands (/sect join) to align yourself with a sect.</p>
        </div>
      `}
    </div>
  `;
}

function renderGameSkillsHTML(data) {
  const p = data.player;
  const MYSTIC_SKILLS = {
    'Taichi Breath': { category: 'taichi', desc: 'A foundation technique balancing Yin and Yang to increase Max HP.' },
    'Meridian Strike': { category: 'meridian', desc: 'A focused attack on pressure points, boosting Attack Power.' },
    'Golden Bell Shield': { category: 'golden', desc: 'A defensive aura that hardens the body, increasing Defense.' }
  };
  
  return `
    <div class="card game-card-inner">
      <div class="game-heading-lg mb-2"><i data-lucide="sparkles" class="game-icon-inline"></i> Martial Techniques Repository</div>
      <p class="text-secondary mb-3" class="game-desc">Learn and upgrade mystic skills. Skills require Gold and sometimes Ebon Iron to upgrade.</p>
      
      <div class="shop-grid" class="flex-col gap-6">
        ${Object.keys(MYSTIC_SKILLS).map(skillName => {
          const s = MYSTIC_SKILLS[skillName];
          const playerSkill = data.skills.find(x => x.skill_name === skillName);
          const currentRank = playerSkill ? playerSkill.rank : 0;
          const cost = (currentRank + 1) * 200;
          return `
            <div class="shop-item-card" style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); border-radius:var(--radius-sm); padding:0.75rem; display:flex; justify-content:space-between; align-items:center;">
              <div class="shop-item-meta" class="items-center gap-6">
                <div class="shop-item-icon" style="font-size:1.4rem; background:rgba(25,118,210,0.1); border:1px solid #1976d2; border-radius:50%; width:42px; height:42px; display:flex; justify-content:center; align-items:center;">${s.category === 'taichi' ? '☯' : s.category === 'meridian' ? '⚡' : '🛡️'}</div>
                <div>
                  <div class="shop-item-name" style="font-weight:700; color:var(--text-primary); font-size:0.9rem;">${skillName} (Rank ${currentRank})</div>
                  <div class="shop-item-desc" style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">${s.desc}</div>
                </div>
              </div>
              <div class="shop-item-buy" style="display:flex; flex-direction:column; align-items:flex-end; gap:0.4rem;">
                <div class="shop-item-cost" class="shop-cost"><i data-lucide="coins" class="icon-14-mr"></i> ${cost} Coins</div>
                <button data-game-action="skillUpgrade" data-game-args='{"key":"${skillName}"}' class="btn btn-primary btn-sm" ${p.gold < cost ? 'disabled' : ''}>Upgrade</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderGameCraftingHTML(data) {
  const p = data.player;
  const recipes = [
    { id: 'attunement_stone', name: 'Attunement Stone', cost: 200, req: null, desc: 'Used to tune stat attributes on Epic and Legendary weapons.' },
    { id: 'talisman', name: 'Talisman of Defense', cost: 150, req: 'Scholar', desc: 'A magical ward that reduces incoming damage by 50% for 2 turns.' },
    { id: 'potion', name: 'Panacea Potion', cost: 100, req: 'Healer', desc: 'Restores 100 HP instantly in combat.' }
  ];
  
  return `
    <div class="card game-card-inner">
      <div class="game-heading-lg mb-2"><i data-lucide="hammer" class="game-icon-inline"></i> Crafting & Forging</div>
      <p class="text-secondary mb-3" class="game-desc">Craft items, talismans, or brew medicines using coins and materials. Some recipes require a specific Career path.</p>
      
      <div class="shop-grid" class="flex-col gap-6">
        ${recipes.map(r => {
          const meetsReq = !r.req || p.career === r.req;
          return `
            <div class="shop-item-card" style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); border-radius:var(--radius-sm); padding:0.75rem; display:flex; justify-content:space-between; align-items:center; opacity: ${meetsReq ? '1' : '0.5'}">
              <div class="shop-item-meta" class="items-center gap-6">
                <div class="shop-item-icon" style="font-size:1.4rem; background:rgba(25,118,210,0.1); border:1px solid #1976d2; border-radius:50%; width:42px; height:42px; display:flex; justify-content:center; align-items:center;">🔨</div>
                <div>
                  <div class="shop-item-name" style="font-weight:700; color:var(--text-primary); font-size:0.9rem;">${r.name}</div>
                  <div class="shop-item-desc" style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">${r.desc}</div>
                  ${r.req ? `<div class="shop-item-desc" style="font-size:0.7rem; color:var(--yellow); margin-top:2px;">Requires Career: ${r.req}</div>` : ''}
                </div>
              </div>
              <div class="shop-item-buy" style="display:flex; flex-direction:column; align-items:flex-end; gap:0.4rem;">
                <div class="shop-item-cost" class="shop-cost"><i data-lucide="coins" class="icon-14-mr"></i> ${r.cost} Coins</div>
                <button data-game-action="craft" data-game-args='{"id":"${r.id}"}' class="btn btn-primary btn-sm" ${p.gold < r.cost || !meetsReq ? 'disabled' : ''}>Craft</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

// ── Global window handlers for inline onclick triggers ─────────────────────────
window.triggerBreakthrough = async () => {
  setLoading();
  const res = await api('/api/user/game/breakthrough', { method: 'POST' });
  if (!res) {
    renderUserGame();
    return;
  }
  
  if (res.logs && typeof res.logs === 'string') {
    res.log = res.logs.split('\n');
  }

  if (res.error) {
    toast(res.error, 'error');
    renderUserGame();
    return;
  }

  if (typeof renderBreakthroughResult === 'function') {
    renderBreakthroughResult(res);
  } else {
    toast(res.message || 'Breakthrough finished!', res.success ? 'success' : 'warning');
    renderUserGame();
  }
};

window.triggerCareerAlign = async (career) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Aligning...';
  const res = await api('/api/user/game/career', {
    method: 'POST',
    body: JSON.stringify({ career })
  });
  if (res && res.success) {
    toast(res.message, 'success');
  } else {
    toast(res?.error || 'Failed to align career', 'error');
  }
  renderUserGame();
};

window.triggerSkillUpgrade = async (skillName) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Upgrading...';
  const res = await api('/api/user/game/skills/upgrade', {
    method: 'POST',
    body: JSON.stringify({ skillName })
  });
  if (res && res.success) {
    toast(res.message, 'success');
  } else {
    toast(res?.error || 'Failed to upgrade skill', 'error');
  }
  renderUserGame();
};

window.triggerExplore = async (region) => {
  setLoading();
  const res = await api('/api/user/game/explore', {
    method: 'POST',
    body: JSON.stringify({ region })
  });
  if (!res) {
    renderUserGame();
    return;
  }
  
  if (!res.success) {
    toast(res.message || 'Explore failed', 'warning');
    renderUserGame();
    return;
  }

  if (res.type === 'combat') {
    renderCombatView(res.combat, State.playerSkills);
  } else if (res.type === 'puzzle') {
    State.activePuzzle = {
      description: res.description,
      puzzle: res.puzzle,
      hasSkill: res.hasSkill,
      regionName: region
    };
    renderUserGame();
  } else {
    // Fortune
    toast(res.description, 'success');
    renderUserGame();
  }
};

window.triggerHunt = async () => {
  setLoading();
  const res = await api('/api/user/game/hunt', { method: 'POST' });
  if (!res) {
    renderUserGame();
    return;
  }
  
  if (!res.success) {
    toast(res.message || 'Hunt failed', 'warning');
    renderUserGame();
    return;
  }

  renderCombatView(res.combat, State.playerSkills);
};

window.triggerBreakthrough = async () => {
  setLoading();
  const res = await api('/api/user/game/breakthrough', { method: 'POST' });
  if (!res) {
    renderUserGame();
    return;
  }

  renderBreakthroughResult(res);
};

window.triggerSolvePuzzle = async (regionName, skillNeeded) => {
  setLoading();
  const res = await api('/api/user/game/solve-puzzle', {
    method: 'POST',
    body: JSON.stringify({ regionName, skillNeeded })
  });
  if (!res) {
    renderUserGame();
    return;
  }

  // Show reward resolution
  $('page-content').innerHTML = `
    <div class="combat-end-card victory">
      <div class="combat-end-title">🏆 Seal Broken!</div>
      <p class="combat-end-subtitle">The puzzle resolved successfully. The container clicked open, releasing spiritual energy.</p>
      
      <div class="combat-end-rewards-grid">
        <div class="end-reward-item">
          <span class="reward-title">Coins Claimed</span>
          <span class="reward-val">💰 +${res.gold} Coins</span>
        </div>
        <div class="end-reward-item">
          <span class="reward-title">Loot Found</span>
          <span class="reward-val">🎁 ${res.loot}</span>
        </div>
      </div>

      <div class="narration-parchment mt-2">
        <div class="parchment-header">📜 Chronicle Entry</div>
        <p class="parchment-body">${res.description.replace(/\n/g, '<br/>')}</p>
      </div>

      <button data-game-action="renderUserGame" class="btn btn-accent mt-2 w-full">
        Back to Town
      </button>
    </div>
  `;
  State.activePuzzle = null;
};

window.triggerFleePuzzle = async () => {
  setLoading();
  const res = await api('/api/user/game/solve-puzzle', {
    method: 'POST',
    body: JSON.stringify({ action: 'flee' })
  });
  if (res && res.success) {
    toast('Returned safely to town.', 'info');
  }
  State.activePuzzle = null;
  renderUserGame();
};

window.triggerCombatAction = async (action) => {
  document.querySelectorAll('.btn-combat-act').forEach(b => b.disabled = true);
  
  const res = await api('/api/user/game/combat', {
    method: 'POST',
    body: JSON.stringify({ action })
  });

  if (!res) {
    renderUserGame();
    return;
  }

  if (res.ended) {
    if (action === 'flee') {
      toast('Fled back to town.', 'info');
      renderUserGame();
      return;
    }
    renderCombatResolution(res);
  } else {
    renderCombatView(res.combat, State.playerSkills);
  }
};

window.switchTownTab = function(tab) {
  State.activeTownTab = tab;
  localStorage.setItem('moonstomper_game_tab', tab);
  renderUserGame();
};

window.triggerEquip = async function(itemId, slot) {
  const res = await api('/api/user/game/equip', {
    method: 'POST',
    body: JSON.stringify({ itemId, slot })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerUnequip = async function(slot) {
  const res = await api('/api/user/game/unequip', {
    method: 'POST',
    body: JSON.stringify({ slot })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerShopBuy = async function(item) {
  const res = await api('/api/user/game/shop/buy', {
    method: 'POST',
    body: JSON.stringify({ item })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerCraft = async function(recipe) {
  const res = await api('/api/user/game/craft', {
    method: 'POST',
    body: JSON.stringify({ recipe })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.renderUserGame = renderUserGame;
export { renderUserGame };
// Re-export game action functions so modules can import them
export const gameActions = {
  loadLeaderboard: window.loadLeaderboard,
  triggerBreakthrough: window.triggerBreakthrough,
  triggerCareerAlign: window.triggerCareerAlign,
  triggerSkillUpgrade: window.triggerSkillUpgrade,
  triggerExplore: window.triggerExplore,
  triggerHunt: window.triggerHunt,
  triggerSolvePuzzle: window.triggerSolvePuzzle,
  triggerFleePuzzle: window.triggerFleePuzzle,
  triggerCombatAction: window.triggerCombatAction,
  switchTownTab: window.switchTownTab,
  triggerEquip: window.triggerEquip,
  triggerUnequip: window.triggerUnequip,
  triggerShopBuy: window.triggerShopBuy,
  triggerCraft: window.triggerCraft,
};
