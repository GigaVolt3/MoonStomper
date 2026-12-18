import { escapeHtml } from './render-safe.js';

// DS7 unified Overlay: one component for dialog (centered on desktop,
// bottom sheet on phone), sheet (always bottom) and full-screen forms.
// Ships alongside the legacy showModal/enhanceModal in core.js; callers
// migrate one surface at a time. Focus trap, Escape handling and focus
// restore mirror enhanceModal (core.js) via a shared stack.

const _overlayStack = [];
let _overlaySeq = 0;

export function normalizeOverlayVariant(variant) {
  return variant === 'sheet' || variant === 'fullscreen' ? variant : 'dialog';
}

// Typed-confirm gate (pure, unit-testable): the input must equal the
// phrase exactly - case-sensitive, no trimming.
export function isTypedPhraseConfirmed(value, phrase) {
  const expected = String(phrase ?? '');
  if (!expected) return false;
  return String(value ?? '') === expected;
}

function focusableEls(dialog) {
  return Array.from(dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(elm => !elm.disabled && elm.getClientRects().length > 0);
}

function syncAppAriaHidden() {
  const appEl = document.getElementById('app');
  if (!appEl) return;
  if (_overlayStack.length > 0) appEl.setAttribute('aria-hidden', 'true');
  else appEl.removeAttribute('aria-hidden');
}

// Registers trap/Escape/restore behavior for a panel already in the DOM.
// Returns a cleanup function (idempotent), mirroring enhanceModal.
function registerOverlay({ panel, onEscape }) {
  const opener = (document.activeElement instanceof HTMLElement && !panel.contains(document.activeElement))
    ? document.activeElement
    : null;
  const entry = { panel, opener, cleaned: false, onKeyDown: null, onEscape };

  function cleanup() {
    if (entry.cleaned) return;
    entry.cleaned = true;
    document.removeEventListener('keydown', entry.onKeyDown);
    const idx = _overlayStack.indexOf(entry);
    if (idx >= 0) _overlayStack.splice(idx, 1);
    syncAppAriaHidden();
    if (opener && opener.isConnected) {
      try { opener.focus({ preventScroll: true }); } catch {}
    }
  }

  entry.onKeyDown = function (e) {
    if (_overlayStack[_overlayStack.length - 1] !== entry) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (onEscape) onEscape();
      else cleanup();
    } else if (e.key === 'Tab') {
      const focusables = focusableEls(panel);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !panel.contains(document.activeElement)) { e.preventDefault(); last.focus(); }
      } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
        e.preventDefault(); first.focus();
      }
    }
  };

  panel._dsOverlayEntry = entry;
  _overlayStack.push(entry);
  document.addEventListener('keydown', entry.onKeyDown);
  syncAppAriaHidden();
  return cleanup;
}

function focusInitial(panel, initialFocus) {
  let target = null;
  if (initialFocus) {
    target = typeof initialFocus === 'string'
      ? panel.querySelector(initialFocus)
      : initialFocus;
  }
  if (!target) target = focusableEls(panel)[0] || null;
  if (target) {
    try { target.focus({ preventScroll: true }); return; } catch {}
  }
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  try { panel.focus({ preventScroll: true }); } catch {}
}

// Applies Overlay semantics to existing modal markup (future migration hook).
export function enhanceOverlay(root, closeFn) {
  const panel = (root.classList && (root.classList.contains('ds-overlay') || root.classList.contains('modal')))
    ? root
    : (root.querySelector ? (root.querySelector('.ds-overlay, .modal') || root) : root);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  if (!panel.getAttribute('aria-labelledby')) {
    const titleEl = panel.querySelector('.ds-overlay-title, .modal-title');
    if (titleEl) {
      if (!titleEl.id) {
        _overlaySeq += 1;
        titleEl.id = `ds-overlay-title-${_overlaySeq}`;
      }
      panel.setAttribute('aria-labelledby', titleEl.id);
    } else if (!panel.getAttribute('aria-label')) {
      panel.setAttribute('aria-label', 'Dialog');
    }
  }
  const closeBtn = panel.querySelector('.ds-overlay-close, .modal-close');
  if (closeBtn && !closeBtn.getAttribute('aria-label')) closeBtn.setAttribute('aria-label', 'Close');
  const cleanup = registerOverlay({
    panel,
    onEscape: () => { cleanup(); if (closeFn) closeFn(); },
  });
  focusInitial(panel);
  return cleanup;
}

// Opens an overlay. bodyHtml is caller-trusted markup (same contract as
// showModal contentHtml); bodyText is escaped. Resolves true on confirm,
// false on cancel/Escape/backdrop/close. onConfirm returning false keeps
// the overlay open (same contract as showModal).
export function openOverlay({
  title = 'Dialog',
  bodyHtml = '',
  bodyText,
  variant = 'dialog',
  size = '',
  confirmLabel = '',
  cancelLabel = '',
  danger = false,
  onConfirm = null,
  onCancel = null,
  showClose = true,
  initialFocus = '',
} = {}) {
  const panelVariant = normalizeOverlayVariant(variant);
  _overlaySeq += 1;
  const titleId = `ds-overlay-title-${_overlaySeq}`;

  const backdrop = document.createElement('div');
  backdrop.className = 'ds-overlay-backdrop google-anno-skip';

  const panel = document.createElement('div');
  const sizeClass = size === 'lg' ? ' ds-overlay--lg' : size === 'xl' ? ' ds-overlay--xl' : '';
  panel.className = `ds-overlay ds-overlay--${panelVariant}${sizeClass}${danger ? ' ds-overlay--danger' : ''}`;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', titleId);

  const header = document.createElement('div');
  header.className = 'ds-overlay-header';
  const heading = document.createElement('h2');
  heading.className = 'ds-overlay-title';
  heading.id = titleId;
  heading.textContent = String(title ?? '');
  header.appendChild(heading);
  if (showClose) {
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ds-overlay-close modal-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', () => cancel());
    header.appendChild(closeBtn);
  }
  panel.appendChild(header);

  const body = document.createElement('div');
  body.className = 'ds-overlay-body';
  if (bodyText !== undefined) {
    const p = document.createElement('p');
    p.textContent = String(bodyText ?? '');
    body.appendChild(p);
  } else if (bodyHtml) {
    body.innerHTML = bodyHtml;
  }
  panel.appendChild(body);

  const hasFooter = Boolean(confirmLabel || cancelLabel);
  let confirmBtn = null;
  if (hasFooter) {
    const footer = document.createElement('div');
    footer.className = 'ds-overlay-footer';
    if (cancelLabel) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary';
      cancelBtn.setAttribute('data-overlay-cancel', '');
      cancelBtn.textContent = String(cancelLabel);
      cancelBtn.addEventListener('click', () => cancel());
      footer.appendChild(cancelBtn);
    }
    if (confirmLabel) {
      confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
      confirmBtn.setAttribute('data-overlay-confirm', '');
      confirmBtn.textContent = String(confirmLabel);
      confirmBtn.addEventListener('click', () => void confirm());
      footer.appendChild(confirmBtn);
    }
    panel.appendChild(footer);
  }

  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  let settled = false;
  let confirming = false;
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  let cleanup = () => {};

  function settle(result) {
    if (settled) return;
    settled = true;
    cleanup();
    backdrop.remove();
    resolvePromise(result);
  }
  function cancel() {
    if (settled) return;
    if (onCancel) { try { onCancel(); } catch {} }
    settle(false);
  }
  async function confirm() {
    if (settled || confirming) return;
    confirming = true;
    if (confirmBtn) confirmBtn.disabled = true;
    try {
      const shouldClose = onConfirm ? await onConfirm() : true;
      if (shouldClose !== false) settle(true);
    } catch {
      settle(false);
    } finally {
      confirming = false;
      if (confirmBtn && !settled) confirmBtn.disabled = false;
    }
  }

  panel._dsOverlayClose = (result) => settle(result === true);
  cleanup = registerOverlay({ panel, onEscape: cancel });
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) cancel(); });
  focusInitial(panel, initialFocus);

  return {
    element: panel,
    backdrop,
    promise,
    close(result = false) { settle(result === true); },
  };
}

export function closeOverlay(result = false) {
  const top = _overlayStack[_overlayStack.length - 1];
  if (!top) return false;
  if (top.panel._dsOverlayClose) top.panel._dsOverlayClose(result === true);
  else if (top.onEscape) top.onEscape();
  return true;
}

function lossesHtml(losses) {
  const list = (Array.isArray(losses) ? losses : [losses])
    .map((loss) => String(loss ?? ''))
    .filter(Boolean);
  if (!list.length) return '';
  return `<p><strong>This cannot be undone.</strong> You will lose:</p><ul class="ds-overlay-losses">${list.map((loss) => `<li>${escapeHtml(loss)}</li>`).join('')}</ul>`;
}

// Plain confirmation built on the unified Overlay.
export function showOverlayConfirm({
  title = 'Confirm',
  body = '',
  bodyText,
  losses = [],
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  variant = 'dialog',
} = {}) {
  const parts = [];
  if (bodyText !== undefined) parts.push(`<p>${escapeHtml(bodyText)}</p>`);
  else if (body) parts.push(String(body));
  parts.push(lossesHtml(losses));
  const handle = openOverlay({
    title, bodyHtml: parts.join(''), variant,
    confirmLabel, cancelLabel, danger,
  });
  handle.element._dsOverlayClose = (result) => handle.close(result);
  return handle.promise;
}

// Destructive confirmation: names what is lost (losses) and styles the
// confirm action as danger.
export function showDestructiveConfirm({
  title = 'Are you sure?',
  body = '',
  bodyText,
  losses = [],
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'dialog',
} = {}) {
  return showOverlayConfirm({ title, body, bodyText, losses, confirmLabel, cancelLabel, danger: true, variant });
}

// Typed confirmation (DS7 variant, formerly M1): confirm stays disabled
// until the input equals phrase exactly. Resolves false on Escape,
// Cancel, backdrop click or close, and restores focus to the opener.
export function showTypedConfirm({
  title = 'Confirm',
  body = '',
  bodyText,
  phrase,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  variant = 'dialog',
} = {}) {
  _overlaySeq += 1;
  const inputId = `ds-overlay-typed-${_overlaySeq}`;
  const intro = bodyText !== undefined
    ? `<p>${escapeHtml(bodyText)}</p>`
    : (body ? String(body) : '');
  const bodyHtml = `${intro}<div class="form-group"><label class="form-label" for="${inputId}">Type <span class="mono">${escapeHtml(phrase ?? '')}</span> to confirm</label><input id="${inputId}" class="form-control ds-overlay-typed-input" type="text" autocomplete="off" spellcheck="false"></div>`;
  const handle = openOverlay({
    title, bodyHtml, variant,
    confirmLabel, cancelLabel, danger,
    initialFocus: '.ds-overlay-typed-input',
  });
  handle.element._dsOverlayClose = (result) => handle.close(result);

  const input = handle.element.querySelector('.ds-overlay-typed-input');
  const confirmBtn = handle.element.querySelector('[data-overlay-confirm]');
  if (input && confirmBtn) {
    const sync = () => { confirmBtn.disabled = !isTypedPhraseConfirmed(input.value, phrase); };
    sync();
    input.addEventListener('input', sync);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !confirmBtn.disabled) {
        e.preventDefault();
        confirmBtn.click();
      }
    });
  }
  return handle.promise;
}

// Text prompt built on the unified Overlay (replaces native prompt calls in
// migrated modules). Resolves the entered string on confirm, null on
// cancel/Escape/backdrop. multiline renders a textarea sheet field.
export function showOverlayPrompt({
  title = 'Input',
  label = '',
  helpText = '',
  defaultValue = '',
  placeholder = '',
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  variant = 'dialog',
  multiline = false,
} = {}) {
  _overlaySeq += 1;
  const inputId = `ds-overlay-prompt-${_overlaySeq}`;
  const field = multiline
    ? `<textarea id="${inputId}" class="form-control ds-overlay-prompt-input" rows="3" placeholder="${escapeHtml(placeholder)}">${escapeHtml(defaultValue)}</textarea>`
    : `<input id="${inputId}" class="form-control ds-overlay-prompt-input" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}">`;
  const bodyHtml = `<div class="form-group"><label class="form-label" for="${inputId}">${escapeHtml(label)}</label>${field}${helpText ? `<div class="field-hint">${escapeHtml(helpText)}</div>` : ''}</div>`;
  let captured = null;
  const handle = openOverlay({
    title, bodyHtml, variant, confirmLabel, cancelLabel,
    initialFocus: '.ds-overlay-prompt-input',
    onConfirm: () => {
      const input = handle.element.querySelector('.ds-overlay-prompt-input');
      captured = input ? input.value : '';
      return true;
    },
  });
  handle.element._dsOverlayClose = (result) => handle.close(result);
  const input = handle.element.querySelector('.ds-overlay-prompt-input');
  const confirmBtn = handle.element.querySelector('[data-overlay-confirm]');
  if (input && confirmBtn && !multiline) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); confirmBtn.click(); }
    });
  }
  return handle.promise.then((ok) => (ok ? captured : null));
}

// Shared shell confirm helper (WS1): names the effect and resolves boolean.
export function confirmAction({
  title = 'Confirm',
  body = '',
  bodyHtml = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  variant = 'dialog',
} = {}) {
  const opts = { title, confirmLabel, cancelLabel, danger: Boolean(danger), variant };
  if (bodyHtml) opts.bodyHtml = String(bodyHtml);
  else opts.bodyText = String(body ?? '');
  return showOverlayConfirm(opts);
}
