import { State, $, initIcons } from '../core.js';

function renderPuzzleView(data) {
  const ap = State.activePuzzle || {
    description: "You stumbled upon an ancient spiritual lock sealing a chest of treasures.",
    puzzle: { skillNeeded: "Taichi Breath" },
    hasSkill: data.skills.some(s => s.category === 'taichi' && s.rank > 0),
    regionName: 'Qinghe'
  };

  const skillIcon = ap.puzzle.skillNeeded.toLowerCase().includes('taichi') ? '<i data-lucide="circle-dot"></i>' : ap.puzzle.skillNeeded.toLowerCase().includes('meridian') ? '<i data-lucide="zap"></i>' : ap.puzzle.skillNeeded.toLowerCase().includes('golden') ? '<i data-lucide="sun"></i>' : '<i data-lucide="star"></i>';

  $('page-content').innerHTML = `
    <div class="rpg-puzzle-card">
      <div class="puzzle-header">
        <span class="puzzle-icon" style="color:var(--accent)"><i data-lucide="puzzle"></i></span>
        <div>
          <div class="puzzle-title">Spiritual Puzzle Seal</div>
          <div class="puzzle-location">Location: ${ap.regionName || 'Outskirts'}</div>
        </div>
      </div>
      
      <div class="puzzle-body">
        <p class="puzzle-desc">${ap.description || 'A mysterious ancient mechanism blocks your way.'}</p>
        
        <div class="puzzle-requirement-card ${ap.hasSkill ? 'met' : 'unmet'}">
          <span class="req-icon">${skillIcon}</span>
          <div class="req-meta">
            <div class="req-label">Skill needed to crack seal</div>
            <div class="req-name">${ap.puzzle.skillNeeded}</div>
            <div class="req-status">${ap.hasSkill ? '<i data-lucide="check" class="icon-14" style="color:var(--green);"></i> Art available in your repository' : '<i data-lucide="x" class="icon-14" style="color:var(--red);"></i> Art not unlocked/trained yet'}</div>
          </div>
        </div>
      </div>

      <div class="puzzle-actions mt-2">
        ${ap.hasSkill ? `
          <button id="solve-puzzle-btn" data-game-action="solvePuzzle" data-game-args='{"region":"${ap.regionName}","skill":"${ap.puzzle.skillNeeded}"}' class="btn btn-accent w-full p-1">
            <i data-lucide="unlock" class="icon-16-mr"></i> Unseal Mechanism & Claim Treasure
          </button>
        ` : `
          <button class="btn btn-disabled w-full p-1" disabled>
            <i data-lucide="lock" class="icon-16-mr"></i> Cannot crack seal (Missing Art)
          </button>
        `}
        <button data-game-action="fleePuzzle" class="btn btn-secondary w-full p-1 mt-1">
          <i data-lucide="log-out" class="icon-16-mr"></i> Flee & Return to Town
        </button>
      </div>
    </div>
  `;
  initIcons();
}

export { renderPuzzleView };
