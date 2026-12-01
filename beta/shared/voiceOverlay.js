import { getSettings, updateSettings } from './notifications.js?v=43';

let bubbleEl = null;
let panelEl = null;
let pipWindow = null;
let voiceState = {
  joined: false,
  peerId: '',
  room: 'vc-beta',
  muted: false,
  deafened: false,
  roster: [],
  speaking: false,
  connecting: false,
  quality: 'good',
  latencyMs: 0
};

let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let bubbleX = null;
let bubbleY = null;
let hasMoved = false;
let callbacks = {
  onMute: () => {},
  onDeafen: () => {},
  onLeave: () => {},
  onOpenVoiceView: () => {}
};




export function initVoiceOverlay(handlers = {}) {
  callbacks = { ...callbacks, ...handlers };
  createBubble();
  createPanel();
  loadSavedPosition();
  renderOverlay();

  window.addEventListener('resize', clampPosition);
  document.addEventListener('click', handleGlobalClick);


  document.addEventListener('visibilitychange', () => {
    const s = getSettings();
    if (document.hidden && voiceState.joined && s.voiceOverlay?.systemPiPEnabled && !pipWindow) {



    }
  });
}

function loadSavedPosition() {
  try {
    const saved = localStorage.getItem('moonstomper_vc_pos');
    if (saved) {
      const pos = JSON.parse(saved);
      if (typeof pos.x === 'number' && typeof pos.y === 'number') {
        bubbleX = pos.x;
        bubbleY = pos.y;
      }
    }
  } catch {}
  if (bubbleX === null || bubbleY === null) {

    bubbleX = window.innerWidth - 80;
    bubbleY = window.innerHeight - 140;
  }
  clampPosition();
}

function savePosition() {
  try {
    localStorage.setItem('moonstomper_vc_pos', JSON.stringify({ x: bubbleX, y: bubbleY }));
  } catch {}
}

export function resetOverlayPosition() {
  bubbleX = window.innerWidth - 80;
  bubbleY = window.innerHeight - 140;
  savePosition();
  renderPosition();
}

function clampPosition() {
  const bWidth = 60;
  const bHeight = 60;
  const minX = 12;
  const maxX = Math.max(12, window.innerWidth - bWidth - 12);
  const minY = 56;
  const maxY = Math.max(56, window.innerHeight - bHeight - 16);

  bubbleX = Math.max(minX, Math.min(maxX, bubbleX));
  bubbleY = Math.max(minY, Math.min(maxY, bubbleY));
  renderPosition();
}

function snapToEdge() {
  const bWidth = 60;
  const midX = window.innerWidth / 2;
  if (bubbleX < midX) {
    bubbleX = 16;
  } else {
    bubbleX = window.innerWidth - bWidth - 16;
  }
  clampPosition();
  savePosition();
}

function renderPosition() {
  if (bubbleEl) {
    bubbleEl.style.left = `${bubbleX}px`;
    bubbleEl.style.top = `${bubbleY}px`;
  }
  if (panelEl && !panelEl.hidden) {
    positionPanel();
  }
}

function positionPanel() {
  if (!panelEl || !bubbleEl) return;
  const pWidth = 310;
  const pHeight = 280;

  let px = bubbleX - pWidth + 60;
  let py = bubbleY - pHeight - 12;


  if (py < 60) {
    py = bubbleY + 70;
  }

  px = Math.max(12, Math.min(window.innerWidth - pWidth - 12, px));
  py = Math.max(60, Math.min(window.innerHeight - pHeight - 12, py));

  panelEl.style.left = `${px}px`;
  panelEl.style.top = `${py}px`;
}

function createBubble() {
  if (bubbleEl) return;
  bubbleEl = document.createElement('div');
  bubbleEl.id = 'vc-floating-bubble';
  bubbleEl.className = 'vc-bubble';
  bubbleEl.style.display = 'none';
  bubbleEl.setAttribute('role', 'button');
  bubbleEl.setAttribute('aria-label', 'Voice Chat Overlay');
  bubbleEl.setAttribute('tabindex', '0');

  bubbleEl.innerHTML = `
    <div class="vc-bubble-icon" id="vc-bubble-icon">🔊</div>
    <div class="vc-bubble-badge status-count" id="vc-bubble-count" hidden>1</div>
    <div class="vc-bubble-badge status-mute" id="vc-bubble-mute" hidden>🔇</div>
    <div class="vc-bubble-badge status-connecting" id="vc-bubble-conn" hidden></div>
  `;

  document.body.appendChild(bubbleEl);


  bubbleEl.addEventListener('pointerdown', onPointerDown);
  bubbleEl.addEventListener('pointermove', onPointerMove);
  bubbleEl.addEventListener('pointerup', onPointerUp);
  bubbleEl.addEventListener('pointercancel', onPointerUp);

  bubbleEl.addEventListener('click', (e) => {
    if (hasMoved) return;
    togglePanel();
  });

  bubbleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      togglePanel();
    }
  });
}

function onPointerDown(e) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  isDragging = true;
  hasMoved = false;
  dragStartX = e.clientX - bubbleX;
  dragStartY = e.clientY - bubbleY;
  bubbleEl.setPointerCapture(e.pointerId);
  bubbleEl.style.transition = 'none';
}

function onPointerMove(e) {
  if (!isDragging) return;
  const newX = e.clientX - dragStartX;
  const newY = e.clientY - dragStartY;
  if (Math.abs(newX - bubbleX) > 3 || Math.abs(newY - bubbleY) > 3) {
    hasMoved = true;
  }
  bubbleX = newX;
  bubbleY = newY;
  clampPosition();
}

function onPointerUp(e) {
  if (!isDragging) return;
  isDragging = false;
  try { bubbleEl.releasePointerCapture(e.pointerId); } catch {}
  bubbleEl.style.transition = '';

  const s = getSettings();
  if (s.voiceOverlay?.edgeSnapping !== false) {
    snapToEdge();
  } else {
    savePosition();
  }
}

function createPanel() {
  if (panelEl) return;
  panelEl = document.createElement('div');
  panelEl.id = 'vc-floating-panel';
  panelEl.className = 'vc-panel';
  panelEl.hidden = true;
  panelEl.setAttribute('role', 'dialog');
  panelEl.setAttribute('aria-label', 'Voice Controls');

  panelEl.innerHTML = `
    <div class="vc-panel-head">
      <div class="vc-panel-title-wrap">
        <div class="vc-panel-title">
          <span>🔊</span> <span id="vc-panel-room-name">vc(beta)</span>
        </div>
        <div class="vc-panel-sub">
          <span class="vc-quality-dot" id="vc-quality-dot"></span>
          <span id="vc-panel-status">Connected</span>
        </div>
      </div>
      <div class="vc-panel-actions">
        <button id="vc-panel-pip" class="vc-icon-btn" title="Pop-out Desktop PiP">⧉</button>
        <button id="vc-panel-expand" class="vc-icon-btn" title="Open Voice Tab">↗</button>
        <button id="vc-panel-close" class="vc-icon-btn" title="Collapse">&times;</button>
      </div>
    </div>
    <div class="vc-panel-roster" id="vc-panel-roster"></div>
    <div class="vc-panel-controls">
      <button id="vc-ctrl-mute" class="vc-ctrl-btn">
        <span class="vc-ctrl-icon">🎙️</span>
        <span class="vc-ctrl-text">Mute</span>
      </button>
      <button id="vc-ctrl-deafen" class="vc-ctrl-btn">
        <span class="vc-ctrl-icon">🎧</span>
        <span class="vc-ctrl-text">Deafen</span>
      </button>
      <button id="vc-ctrl-leave" class="vc-ctrl-btn disconnect">
        <span class="vc-ctrl-icon">📞</span>
        <span class="vc-ctrl-text">Disconnect</span>
      </button>
    </div>
  `;

  document.body.appendChild(panelEl);

  panelEl.querySelector('#vc-panel-close')?.addEventListener('click', () => {
    panelEl.hidden = true;
  });

  panelEl.querySelector('#vc-panel-expand')?.addEventListener('click', () => {
    panelEl.hidden = true;
    callbacks.onOpenVoiceView?.();
  });

  panelEl.querySelector('#vc-panel-pip')?.addEventListener('click', () => {
    toggleDocumentPiP();
  });

  panelEl.querySelector('#vc-ctrl-mute')?.addEventListener('click', () => {
    callbacks.onMute?.();
  });

  panelEl.querySelector('#vc-ctrl-deafen')?.addEventListener('click', () => {
    callbacks.onDeafen?.();
  });

  panelEl.querySelector('#vc-ctrl-leave')?.addEventListener('click', () => {
    panelEl.hidden = true;
    callbacks.onLeave?.();
  });
}

function togglePanel() {
  if (!panelEl) return;
  panelEl.hidden = !panelEl.hidden;
  if (!panelEl.hidden) {
    positionPanel();
    renderRoster();
  }
}

function handleGlobalClick(e) {
  if (!panelEl || panelEl.hidden) return;
  const target = e.target;
  if (!panelEl.contains(target) && !bubbleEl.contains(target)) {
    const s = getSettings();
    if (s.voiceOverlay?.autoCollapse !== false) {
      panelEl.hidden = true;
    }
  }
}




export function updateVoiceOverlayState(newState) {
  voiceState = { ...voiceState, ...newState };
  renderOverlay();
  if (pipWindow && !pipWindow.closed) {
    renderPiPContent();
  }

  if (typeof window !== 'undefined' && window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
    try {
      const payload = {
        cmd: 'overlay-update',
        joined: !!voiceState.joined,
        room: voiceState.room || 'vc(beta)',
        muted: !!voiceState.muted,
        deafened: !!voiceState.deafened,
        speaking: !!voiceState.speaking,
        count: (voiceState.roster ? voiceState.roster.length : 0) + 1
      };
      window.chrome.webview.postMessage(JSON.stringify(payload));
    } catch {}
  }
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOverlay() {
  const isNative = typeof window !== 'undefined' && window.chrome && window.chrome.webview;
  if (isNative) {


    if (bubbleEl) bubbleEl.style.display = 'none';
    if (panelEl) panelEl.hidden = true;
    return;
  }

  const s = getSettings();
  const enabled = s.voiceOverlay?.enabled !== false && s.voiceOverlay?.inAppEnabled !== false;

  if (!voiceState.joined || !enabled) {
    if (bubbleEl) bubbleEl.style.display = 'none';
    if (panelEl) panelEl.hidden = true;
    if (pipWindow && !pipWindow.closed && !voiceState.joined) {
      try { pipWindow.close(); } catch {}
      pipWindow = null;
    }
    return;
  }

  if (bubbleEl) {
    bubbleEl.style.display = 'flex';
    bubbleEl.style.opacity = `${s.voiceOverlay?.opacity ?? 0.95}`;


    if (voiceState.speaking) {
      bubbleEl.classList.add('speaking');
    } else {
      bubbleEl.classList.remove('speaking');
    }


    const muteBadge = bubbleEl.querySelector('#vc-bubble-mute');
    if (muteBadge) {
      if (voiceState.deafened) {
        muteBadge.textContent = '🔇';
        muteBadge.hidden = false;
        muteBadge.className = 'vc-bubble-badge status-deafen';
      } else if (voiceState.muted) {
        muteBadge.textContent = '🎙️';
        muteBadge.hidden = false;
        muteBadge.className = 'vc-bubble-badge status-mute';
      } else {
        muteBadge.hidden = true;
      }
    }


    const countBadge = bubbleEl.querySelector('#vc-bubble-count');
    if (countBadge) {
      const totalParticipants = (voiceState.roster?.length || 0) + 1;
      if (s.voiceOverlay?.showCount !== false && totalParticipants > 1) {
        countBadge.textContent = String(totalParticipants);
        countBadge.hidden = false;
      } else {
        countBadge.hidden = true;
      }
    }


    const connBadge = bubbleEl.querySelector('#vc-bubble-conn');
    if (connBadge) {
      connBadge.hidden = !voiceState.connecting;
    }
  }


  if (panelEl && !panelEl.hidden) {
    const muteBtn = panelEl.querySelector('#vc-ctrl-mute');
    if (muteBtn) {
      muteBtn.classList.toggle('active', !!voiceState.muted);
      muteBtn.querySelector('.vc-ctrl-text').textContent = voiceState.muted ? 'Unmute' : 'Mute';
    }

    const deafenBtn = panelEl.querySelector('#vc-ctrl-deafen');
    if (deafenBtn) {
      deafenBtn.classList.toggle('active', !!voiceState.deafened);
      deafenBtn.querySelector('.vc-ctrl-text').textContent = voiceState.deafened ? 'Undeafen' : 'Deafen';
    }

    const statusText = panelEl.querySelector('#vc-panel-status');
    const qDot = panelEl.querySelector('#vc-quality-dot');
    if (statusText) {
      if (voiceState.connecting) {
        statusText.textContent = 'Reconnecting…';
        if (qDot) qDot.className = 'vc-quality-dot degraded';
      } else {
        const ping = voiceState.latencyMs ? `${voiceState.latencyMs}ms · ` : '';
        statusText.textContent = `${ping}RTC Connected`;
        if (qDot) qDot.className = 'vc-quality-dot';
      }
    }

    renderRoster();
  }
}

function renderRoster() {
  if (!panelEl) return;
  const rosterWrap = panelEl.querySelector('#vc-panel-roster');
  if (!rosterWrap) return;

  const myUsername = document.querySelector('#drop-name')?.textContent || 'You';
  const participants = [
    {
      id: voiceState.peerId || 'me',
      username: myUsername,
      isMe: true,
      speaking: voiceState.speaking,
      muted: voiceState.muted,
      deafened: voiceState.deafened
    },
    ...(voiceState.roster || []).map((p) => ({
      id: p.id || p.peerId,
      username: p.username || p.name || 'Member',
      isMe: false,
      speaking: !!p.speaking,
      muted: !!p.muted,
      deafened: !!p.deafened
    }))
  ];

  rosterWrap.innerHTML = participants.map((p) => {
    const initial = (p.username[0] || 'M').toUpperCase();
    const statusLabel = p.deafened ? '🔇 Deafened' : (p.muted ? '🎙️ Muted' : (p.speaking ? 'Speaking' : ''));
    return `
      <div class="vc-roster-row">
        <div class="vc-roster-left">
          <div class="vc-roster-avatar ${p.speaking ? 'speaking' : ''}">${esc(initial)}</div>
          <span class="vc-roster-name">${esc(p.username)}${p.isMe ? ' <small style="color:var(--dim)">(you)</small>' : ''}</span>
        </div>
        <div class="vc-roster-status">${esc(statusLabel)}</div>
      </div>
    `;
  }).join('');
}




export async function toggleDocumentPiP() {
  if (pipWindow && !pipWindow.closed) {
    pipWindow.close();
    pipWindow = null;
    return;
  }

  if (!('documentPictureInPicture' in window)) {

    alert('Document Picture-in-Picture is not supported in this browser.\nUse Chrome, Edge (116+), or the MoonStomper PC app for system-wide always-on-top overlay.');
    return;
  }

  try {
    pipWindow = await window.documentPictureInPicture.requestWindow({
      width: 320,
      height: 380
    });


    [...document.styleSheets].forEach((styleSheet) => {
      try {
        const cssRules = [...styleSheet.cssRules].map((rule) => rule.cssText).join('');
        const style = document.createElement('style');
        style.textContent = cssRules;
        pipWindow.document.head.appendChild(style);
      } catch {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.type = styleSheet.type;
        link.media = styleSheet.media;
        link.href = styleSheet.href;
        pipWindow.document.head.appendChild(link);
      }
    });


    const fontStyle = document.createElement('style');
    fontStyle.textContent = `
      body { margin:0; padding:0; background:#0d1117; color:#e6edf3; font-family:'Segoe UI',system-ui,sans-serif; overflow:hidden; }
      .vc-panel { position:static !important; width:100% !important; height:100vh !important; border-radius:0 !important; border:0 !important; animation:none !important; }
    `;
    pipWindow.document.head.appendChild(fontStyle);

    pipWindow.addEventListener('pagehide', () => {
      pipWindow = null;
    });

    renderPiPContent();
  } catch (err) {
    console.warn('[VoiceOverlay] Document PiP failed:', err);
  }
}

function renderPiPContent() {
  if (!pipWindow || pipWindow.closed) return;
  const doc = pipWindow.document;

  let container = doc.getElementById('vc-pip-wrap');
  if (!container) {
    container = doc.createElement('div');
    container.id = 'vc-pip-wrap';
    container.className = 'vc-pip-container';
    doc.body.appendChild(container);
  }

  const myUsername = document.querySelector('#drop-name')?.textContent || 'You';
  const participants = [
    {
      id: voiceState.peerId || 'me',
      username: myUsername,
      isMe: true,
      speaking: voiceState.speaking,
      muted: voiceState.muted,
      deafened: voiceState.deafened
    },
    ...(voiceState.roster || []).map((p) => ({
      id: p.id || p.peerId,
      username: p.username || p.name || 'Member',
      isMe: false,
      speaking: !!p.speaking,
      muted: !!p.muted,
      deafened: !!p.deafened
    }))
  ];

  container.innerHTML = `
    <div class="vc-panel-head">
      <div class="vc-panel-title-wrap">
        <div class="vc-panel-title"><span>🔊</span> <span>vc(beta)</span></div>
        <div class="vc-panel-sub"><span class="vc-quality-dot"></span> <span>Always-on-Top Overlay</span></div>
      </div>
      <button id="pip-close-btn" class="vc-icon-btn" title="Return to App">✕</button>
    </div>
    <div class="vc-panel-roster">
      ${participants.map((p) => `
        <div class="vc-roster-row">
          <div class="vc-roster-left">
            <div class="vc-roster-avatar ${p.speaking ? 'speaking' : ''}">${esc((p.username[0] || 'M').toUpperCase())}</div>
            <span class="vc-roster-name">${esc(p.username)}${p.isMe ? ' (you)' : ''}</span>
          </div>
          <div class="vc-roster-status">${p.deafened ? '🔇' : (p.muted ? '🎙️' : (p.speaking ? '🔊' : ''))}</div>
        </div>
      `).join('')}
    </div>
    <div class="vc-panel-controls">
      <button id="pip-mute-btn" class="vc-ctrl-btn ${voiceState.muted ? 'active' : ''}">
        <span>🎙️</span> <span>${voiceState.muted ? 'Unmute' : 'Mute'}</span>
      </button>
      <button id="pip-deafen-btn" class="vc-ctrl-btn ${voiceState.deafened ? 'active' : ''}">
        <span>🎧</span> <span>${voiceState.deafened ? 'Undeafen' : 'Deafen'}</span>
      </button>
      <button id="pip-leave-btn" class="vc-ctrl-btn disconnect">
        <span>📞</span> <span>Disconnect</span>
      </button>
    </div>
  `;

  doc.getElementById('pip-close-btn')?.addEventListener('click', () => {
    pipWindow.close();
    pipWindow = null;
  });

  doc.getElementById('pip-mute-btn')?.addEventListener('click', () => {
    callbacks.onMute?.();
  });

  doc.getElementById('pip-deafen-btn')?.addEventListener('click', () => {
    callbacks.onDeafen?.();
  });

  doc.getElementById('pip-leave-btn')?.addEventListener('click', () => {
    callbacks.onLeave?.();
    pipWindow.close();
    pipWindow = null;
  });
}
