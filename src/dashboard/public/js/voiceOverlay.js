// Voice overlay: floating compact panel listing who is in the current voice
// room and who is speaking. Restores the beta-shell PiP voice overlay on the
// website. Reads state from window.MoonVoiceDock; never opens its own room.

import { escapeHtml } from './render-safe.js';
import { loadNotificationSettings } from './notificationSettings.js';

const IS_EMBEDDED = typeof window !== 'undefined' && window.parent !== window;
const POS_KEY = 'moon_voice_overlay_pos';
const MIN_KEY = 'moon_voice_overlay_min';

const prefs = {
  enabled: true,
  inAppEnabled: true,
  onlyWhenConnected: true,
  showMicStatus: true,
  size: 'compact',
  opacity: 0.75,
};

let root = null;
let minimized = false;
let dragged = false;

function loadPrefs() {
  try {
    const saved = JSON.parse(window.localStorage.getItem('moon_voice_overlay_prefs') || 'null');
    if (saved && typeof saved === 'object') Object.assign(prefs, saved);
    minimized = window.localStorage.getItem(MIN_KEY) === '1';
  } catch {}
}

async function fetchPrefs() {
  try {
    const vo = (await loadNotificationSettings())?.voiceOverlay;
    if (vo && typeof vo === 'object') {
      prefs.enabled = vo.enabled !== false;
      prefs.inAppEnabled = vo.inAppEnabled !== false;
      prefs.onlyWhenConnected = vo.onlyWhenConnected !== false;
      prefs.showMicStatus = vo.showMicStatus !== false;
      if (['compact', 'medium', 'large'].includes(vo.size)) prefs.size = vo.size;
      if (typeof vo.opacity === 'number') prefs.opacity = Math.max(0.35, Math.min(1, vo.opacity));
      try { window.localStorage.setItem('moon_voice_overlay_prefs', JSON.stringify(vo)); } catch {}
    }
  } catch {}
}

function state() {
  try { return window.MoonVoiceDock?.state?.() || null; } catch { return null; }
}

function visible() {
  if (IS_EMBEDDED) return false;
  if (!prefs.enabled || !prefs.inAppEnabled) return false;
  if (!window.MoonVoiceDock?.enabled) return false;
  const s = state();
  if (!s?.active) return false;
  if (prefs.onlyWhenConnected && !s.active) return false;
  return true;
}

function applyPosition() {
  if (!root) return;
  let pos = null;
  try { pos = JSON.parse(window.localStorage.getItem(POS_KEY) || 'null'); } catch {}
  if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
    const maxLeft = Math.max(8, window.innerWidth - (root.offsetWidth || 240) - 8);
    const maxTop = Math.max(8, window.innerHeight - (root.offsetHeight || 140) - 8);
    root.style.left = `${Math.max(8, Math.min(maxLeft, pos.left))}px`;
    root.style.top = `${Math.max(8, Math.min(maxTop, pos.top))}px`;
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  }
}

function render() {
  if (!root) return;
  if (!visible()) {
    root.innerHTML = '';
    root.classList.remove('is-on');
    return;
  }
  const s = state();
  const label = s.label || 'Voice';
  const people = [
    { name: 'You', speaking: Boolean(s.selfSpeaking), muted: s.muted, deafened: s.deafened },
    ...(s.peers || []).map((p) => ({ name: p.username || 'User', speaking: Boolean(p.speaking), muted: false, deafened: false })),
  ];
  root.className = `vo-panel vo-size-${prefs.size}${minimized ? ' is-min' : ''}`;
  root.style.opacity = String(prefs.opacity);
  root.classList.add('is-on');
  if (minimized) {
    root.innerHTML = `
      <div class="vo-head" data-vo-drag>
        <span class="vo-grip" role="img" aria-label="Drag to move" title="Drag to move"><span aria-hidden="true">&#8942;&#8942;</span></span>
        <span class="vo-live" aria-hidden="true"></span>
        <span class="vo-title">${escapeHtml(label)} voice \u00B7 ${people.length}</span>
        <button type="button" class="vo-btn vd-44" style="min-height:44px" data-vo="expand" aria-label="Expand voice overlay" title="Expand voice overlay"><span aria-hidden="true">&#9650;</span> Expand</button>
      </div>`;
  } else {
    root.innerHTML = `
      <div class="vo-head" data-vo-drag>
        <span class="vo-grip" role="img" aria-label="Drag to move" title="Drag to move"><span aria-hidden="true">&#8942;&#8942;</span></span>
        <span class="vo-live" aria-hidden="true"></span>
        <span class="vo-title">${escapeHtml(label)} voice</span>
        <button type="button" class="vo-btn vd-44" style="min-height:44px" data-vo="min" aria-label="Minimize voice overlay" title="Minimize voice overlay"><span aria-hidden="true">&#9660;</span> Minimize</button>
      </div>
      <ul class="vo-people">
        ${people.map((p) => `<li class="vo-person${p.speaking ? ' is-speaking' : ''}">
          <span class="vo-avatar" aria-hidden="true">${escapeHtml((p.name[0] || '?').toUpperCase())}</span>
          <span class="vo-name">${escapeHtml(p.name)}</span>
          ${prefs.showMicStatus && p.deafened ? '<span class="vo-tag" aria-label="Deafened">Deaf</span>' : prefs.showMicStatus && p.muted ? '<span class="vo-tag" aria-label="Muted">Muted</span>' : ''}
          ${p.speaking ? '<span class="vo-speaking" aria-label="Speaking"></span>' : ''}
        </li>`).join('')}
      </ul>
      <div class="vo-actions">
        <span class="vo-state" aria-live="polite">${s.deafened ? 'Deafened' : s.muted ? 'Muted' : 'Live'}</span>
        <button type="button" class="vo-btn vd-44" style="min-height:44px" data-vo="dock" aria-label="Open voice controls" title="Mute, deafen or leave from the voice dock">Voice controls</button>
      </div>`;
  }
  applyPosition();
}

function persistPosition(left, top) {
  try { window.localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) })); } catch {}
}

function wireDrag(handle) {
  if (!handle) return;
  handle.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('[data-vo]')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rect = root.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const startLeft = rect.left;
    const startTop = rect.top;
    dragged = false;
    handle.setPointerCapture?.(event.pointerId);
    const move = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragged = true;
      const maxLeft = Math.max(8, window.innerWidth - root.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - root.offsetHeight - 8);
      const left = Math.max(8, Math.min(maxLeft, startLeft + dx));
      const top = Math.max(8, Math.min(maxTop, startTop + dy));
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    };
    const up = (ev) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      try { handle.releasePointerCapture?.(ev.pointerId); } catch {}
      if (dragged) {
        const rectNow = root.getBoundingClientRect();
        persistPosition(rectNow.left, rectNow.top);
      }
      // The click that ends a drag comes first; later clicks are real ones.
      setTimeout(() => { dragged = false; }, 0);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
}

function mount() {
  if (IS_EMBEDDED) return;
  loadPrefs();
  root = document.createElement('div');
  root.id = 'moon-voice-overlay';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Voice overlay');
  document.body.appendChild(root);
  root.addEventListener('click', (event) => {
    const btn = event.target.closest?.('[data-vo]');
    if (!btn) return;
    const action = btn.dataset.vo;
    if (action === 'min' || action === 'expand') {
      if (dragged) return;
      minimized = action === 'min';
      try { window.localStorage.setItem(MIN_KEY, minimized ? '1' : '0'); } catch {}
      render();
      return;
    }
    if (action === 'dock') window.MoonVoiceDock?.openSheet?.();
  });
  const observer = new MutationObserver(() => {
    const handle = root.querySelector('[data-vo-drag]');
    if (handle && handle.dataset.voDragWired !== '1') {
      handle.dataset.voDragWired = '1';
      wireDrag(handle);
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  // Only people in a voice channel see the overlay, so the saved settings are
  // read when the first call starts, not on every page (or for guests).
  let prefsAsked = false;
  window.addEventListener('moonvoice:change', () => {
    render();
    if (prefsAsked || !state()?.active) return;
    prefsAsked = true;
    fetchPrefs().then(render).catch(() => {});
  });
  window.addEventListener('moonvoice:prefs', (event) => {
    const vo = event.detail;
    if (vo && typeof vo === 'object') Object.assign(prefs, vo);
    render();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== 'moon_voice_overlay_prefs') return;
    loadPrefs();
    render();
  });
  window.addEventListener('resize', () => { if (root) applyPosition(); });
  render();
}

if (!IS_EMBEDDED) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
}
