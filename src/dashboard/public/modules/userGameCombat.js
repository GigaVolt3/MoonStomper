import { State, $, initIcons } from '../core.js';
import { escHtml } from '../app.js';

function renderCombatView(combat, skills) {
  const activeSkills = skills || State.playerSkills || [];

  const enemyHpPercent = Math.max(0, Math.floor((combat.enemy_hp / combat.enemy_max_hp) * 100));
  const playerHpPercent = Math.max(0, Math.min(100, Math.floor((combat.player_hp / 100) * 100)));
  const vitalityPercent = Math.min(100, combat.vitality);

  const lines = (combat.combat_log || '').split('\n').filter(Boolean);
  const combatSkills = activeSkills.filter(s => ['taichi', 'meridian', 'celestial', 'golden'].includes(s.category.toLowerCase()) && s.rank > 0);

  $('page-content').innerHTML = `
    <div class="combat-grid">
      <div class="combat-header-row mb-1">
        <div class="combat-phase">💥 Phase ${combat.phase} / 10</div>
        <div class="combat-state-label">ACTIVE BATTLE CONFLICT</div>
      </div>

      <div class="grid-2 mb-2">
        <div class="combat-fighter-card enemy">
          <div class="fighter-meta">
            <span class="fighter-name"><i data-lucide="skull" class="icon-16"></i> ${combat.enemy_name}</span>
            <span class="fighter-level">Lv. ${combat.enemy_lvl || '?'}</span>
          </div>
          <div class="progress-bar-wrap mt-1">
            <div class="progress-bar red" style="width: ${enemyHpPercent}%"></div>
          </div>
          <div class="fighter-stats-sub">${combat.enemy_hp} / ${combat.enemy_max_hp} HP (${enemyHpPercent}%)</div>
        </div>

        <div class="combat-fighter-card player">
          <div class="fighter-meta">
            <span class="fighter-name"><i data-lucide="user" class="icon-16"></i> Cultivator (You)</span>
            <span class="fighter-level">Active HP</span>
          </div>
          
          <div class="progress-bar-wrap mt-1">
            <div class="progress-bar red" style="width: ${playerHpPercent}%"></div>
          </div>
          <div class="fighter-stats-sub">${combat.player_hp} HP</div>

          ${combat.player_shield > 0 ? `
            <div class="progress-bar-wrap shield mt-1">
              <div class="progress-bar cyan" style="width: 100%"></div>
            </div>
            <div class="fighter-stats-sub" style="color:var(--cyan)"><i data-lucide="shield" class="icon-14"></i> +${combat.player_shield} Active Shield</div>
          ` : ''}

          <div class="progress-bar-wrap vitality mt-1">
            <div class="progress-bar yellow" style="width: ${vitalityPercent}%"></div>
          </div>
          <div class="fighter-stats-sub" style="color:var(--yellow)"><i data-lucide="zap" class="icon-14"></i> ${combat.vitality} / 100 Vitality (Energy)</div>
        </div>
      </div>

      <div class="combat-terminal-card mb-2">
        <div class="combat-terminal-header">Battle Chronicle Console</div>
        <div id="combat-log-scroll" class="combat-terminal-scroll">
          ${lines.map(line => {
            let cls = 'log-normal';
            if (line.startsWith('+')) cls = 'log-player';
            else if (line.startsWith('-')) cls = 'log-enemy';
            else if (line.startsWith('~')) cls = 'log-status';
            return `<div class="log-line ${cls}">${escHtml(line)}</div>`;
          }).join('')}
        </div>
      </div>

      <div class="combat-actions-card">
        <div class="actions-label">Choose Martial Action:</div>
        
        <div class="combat-actions-grid mt-1">
          <button data-game-action="combatAction" data-game-args='{"type":"martial"}' class="btn-combat-act strike" title="Standard physical attack">
            <i data-lucide="sword" class="icon-14-mr"></i> Martial Strike
          </button>
          
          <button data-game-action="combatAction" data-game-args='{"type":"special"}' class="btn-combat-act special" title="Heavy weapon strike, requires 25 Vitality">
            <i data-lucide="flame" class="icon-14-mr"></i> Weapon Special
          </button>

          <button data-game-action="combatAction" data-game-args='{"type":"block"}' class="btn-combat-act block" title="Defense stance, restores Shield & Vitality">
            <i data-lucide="shield" class="icon-14-mr"></i> Stance Block
          </button>

          <button data-game-action="combatAction" data-game-args='{"type":"flee"}' class="btn-combat-act flee" title="Abandon combat and escape back to town">
            <i data-lucide="person-standing" class="icon-14-mr"></i> Retreat Flee
          </button>
        </div>

        ${combatSkills.length > 0 ? `
          <div class="actions-label mt-2">Activate Active Inner Way Skills:</div>
          <div class="combat-skills-grid mt-1">
            ${combatSkills.map(s => {
              const icons = { taichi: '<i data-lucide="circle-dot"></i>', meridian: '<i data-lucide="zap"></i>', celestial: '<i data-lucide="star"></i>', golden: '<i data-lucide="sun"></i>' };
              const icon = icons[s.category.toLowerCase()] || '<i data-lucide="sparkles"></i>';
              return `
                <button data-game-action="combatAction" data-game-args='{"type":"${s.category.toLowerCase()}"}' class="btn-combat-act skill-${s.category.toLowerCase()}" style="display:flex;align-items:center;justify-content:center;gap:4px;">
                  <span style="display:flex;align-items:center;justify-content:center;width:14px;height:14px;">${icon}</span> ${s.skill_name} (${s.category.toUpperCase()})
                </button>
              `;
            }).join('')}
          </div>
        ` : ''}

      </div>
    </div>
  `;

  const scroll = $('combat-log-scroll');
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
  initIcons();
}

function renderCombatResolution(res) {
  const isWin = res.playerWon;
  const results = res.endResults || {};
  
  $('page-content').innerHTML = `
    <div class="combat-end-card ${isWin ? 'victory' : 'defeat'}">
      <div class="combat-end-title">${isWin ? '<i data-lucide="trophy" style="width:24px;height:24px;vertical-align:middle;margin-right:6px"></i> VICTORY' : '<i data-lucide="skull" style="width:24px;height:24px;vertical-align:middle;margin-right:6px"></i> DEFEAT'}</div>
      <p class="combat-end-subtitle">${isWin ? 'You stood victorious in the martial clash!' : 'Your health reached zero. You woke up back in town.'}</p>
      
      <div class="combat-end-rewards-grid">
        <div class="end-reward-item">
          <span class="reward-title">Experience Gained</span>
          <span class="reward-val" style="color:var(--purple)">+${results.xpReward || 0} XP</span>
        </div>
        <div class="end-reward-item">
          <span class="reward-title">Gold Gained</span>
          <span class="reward-val" style="color:var(--yellow)">+${results.goldReward || 0} Coins</span>
        </div>
        <div class="end-reward-item">
          <span class="reward-title">Loot Obtained</span>
          <span class="reward-val" style="color:${results.lootDropped ? 'var(--cyan)' : 'var(--text-muted)'}">
            ${results.lootDropped ? `🎁 ${results.lootDropped}` : 'None'}
          </span>
        </div>
      </div>

      ${results.narration ? `
        <div class="narration-parchment mt-2">
          <div class="parchment-header">📜 Chronicle of the Encounter</div>
          <p class="parchment-body">${results.narration.replace(/\n/g, '<br/>')}</p>
        </div>
      ` : ''}

      <div class="combat-logs-card mt-2">
        <div class="card-title">📖 Battle Chronicle Log</div>
        <div class="combat-terminal-scroll" style="max-height: 200px">
          ${(results.log || []).map(line => `<div class="log-line">${escHtml(line)}</div>`).join('')}
        </div>
      </div>

      <button data-game-action="renderUserGame" class="btn btn-accent mt-2 w-full">
        Back to Town
      </button>
    </div>
  `;
}

function renderBreakthroughResult(res) {
  const isWin = res.success;
  $('page-content').innerHTML = `
    <div class="combat-end-card ${isWin ? 'victory' : 'defeat'}">
      <div class="combat-end-title">${isWin ? '🏆 Breakthrough Success!' : '💀 Breakthrough Failed'}</div>
      <p class="combat-end-subtitle">${isWin ? 'You have shattered the barriers of your cultivation stage!' : 'The sentinel proved too strong. Meditate and try again.'}</p>
      
      <div class="combat-end-rewards-grid">
        <div class="end-reward-item">
          <span class="reward-title">Adversary Stage Boss</span>
          <span class="reward-val">${res.bossName || 'Realm Guardian'}</span>
        </div>
        <div class="end-reward-item">
          <span class="reward-title">Breakthrough Status</span>
          <span class="reward-val" style="color:${isWin ? 'var(--green)' : 'var(--red)'}">${isWin ? 'Succeeded' : 'Failed'}</span>
        </div>
      </div>

      ${res.narration ? `
        <div class="narration-parchment mt-2">
          <div class="parchment-header">📜 Martial Record & Chronicle</div>
          <p class="parchment-body">${res.narration.replace(/\n/g, '<br/>')}</p>
        </div>
      ` : ''}

      <div class="combat-logs-card mt-2">
        <div class="card-title">📖 Full Battle Log</div>
        <div class="combat-terminal-scroll" style="max-height: 200px">
          ${(res.log || []).map(line => `<div class="log-line">${escHtml(line)}</div>`).join('')}
        </div>
      </div>

      <button data-game-action="renderUserGame" class="btn btn-accent mt-2 w-full">
        Back to Town
      </button>
    </div>
  `;
}

export { renderCombatView, renderCombatResolution, renderBreakthroughResult };
