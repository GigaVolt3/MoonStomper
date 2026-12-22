import { getActiveWikiPage, getActiveWikiBlocks, getWikiUserRole, setWikiUserRole } from './state.js';
import { api, toast, getState } from './context.js';
import { wikiExitEditMode } from './editor.js';
import { clearDraft } from './editor/auto-save.js';
import { delegate } from '../js/delegated.js';
import { wikiEscape, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { isWikiOffline } from './offline-cache.js';

delegate('click', {
  'wiki.save.close-overlay': function (el) {
    wikiCloseOverlay(el.dataset.overlayId);
  },
  'wiki.save.submit': function () { window.wikiExecuteSaveBlocks(); }
});

// W2: trusted editors publish directly; everyone else submits for review.
// The server stays the gatekeeper (requireWikiRole('trusted_editor') on PUT);
// this branch only mirrors that rule so the UI offers the right action.
var TRUSTED_ROLES = ['trusted_editor', 'moderator', 'admin'];

function isTrustedRole(role) {
  return TRUSTED_ROLES.indexOf(role) >= 0;
}

async function resolveWikiRole() {
  var cached = getWikiUserRole();
  if (!getState() || !getState().user) return cached || 'viewer';
  var res = await api('/api/wiki/users/role').catch(function () { return null; });
  if (res && res.role) {
    setWikiUserRole(res.role);
    return res.role;
  }
  return cached || 'viewer';
}

function showWikiConflictBanner(currentVersion, baseVersion) {
  var page = getActiveWikiPage();
  var existing = document.getElementById('wiki-conflict-banner');
  if (existing) existing.remove();

  // Reload the known version so a deliberate retry uses the fresh base.
  // The draft blocks themselves are untouched: nothing is overwritten.
  if (page && currentVersion !== null && currentVersion !== undefined && !isNaN(Number(currentVersion))) {
    page.version = Number(currentVersion);
  }

  var banner = document.createElement('div');
  banner.id = 'wiki-conflict-banner';
  banner.className = 'wiki-warning-banner wiki-conflict-banner';
  banner.setAttribute('role', 'alert');
  var baseText = (baseVersion !== null && baseVersion !== undefined && baseVersion !== '')
    ? ' (you started from v' + wikiEscape(String(baseVersion)) + ')'
    : '';
  banner.innerHTML =
    '<span><strong>Page changed since you started editing.</strong> ' +
    'Someone saved v' + wikiEscape(String(currentVersion)) + baseText + ' while your draft was open. ' +
    'Your draft below is safe and was not overwritten.</span> ' +
    '<button type="button" class="btn btn-sm btn-secondary" id="wiki-conflict-view">View changes in v' + wikiEscape(String(currentVersion)) + '</button> ' +
    '<button type="button" class="btn btn-sm btn-secondary" id="wiki-conflict-dismiss">Dismiss</button>';

  var contentArea = document.getElementById('wiki-content');
  if (contentArea) {
    contentArea.insertBefore(banner, contentArea.firstChild);
  } else {
    document.body.appendChild(banner);
  }

  var viewBtn = banner.querySelector('#wiki-conflict-view');
  if (viewBtn) {
    viewBtn.addEventListener('click', function () {
      if (page && typeof window.wikiShowHistory === 'function') {
        window.wikiShowHistory(page.id);
      }
    });
  }
  var dismissBtn = banner.querySelector('#wiki-conflict-dismiss');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', function () { banner.remove(); });
  }
  toast('Page changed since you started editing. Your draft is safe - review the latest version, then try again.', 'error');
}

window.wikiShowConflictBanner = showWikiConflictBanner;

window.wikiSaveBlocks = async function () {
  if (isWikiOffline()) {
    toast('Editing is paused while offline. Your draft is kept on this device.', 'warning');
    return;
  }
  var role = await resolveWikiRole();
  var trusted = isTrustedRole(role);
  var title = trusted ? 'Publish changes' : 'Submit edit';
  var actionLabel = trusted ? 'Publish changes' : 'Submit for review';
  var reasonHint = trusted
    ? 'Describe your changes (optional)'
    : 'Describe your changes (required)';
  var reasonPlaceholder = trusted
    ? 'e.g. Added section on GvG builds'
    : 'e.g. Added section on GvG builds';

  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-save-overlay';
  overlay.dataset.wikiTrusted = trusted ? '1' : '0';
  overlay.innerHTML = '<div class="wiki-edit-block-modal"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">' + title + '</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.save.close-overlay" data-overlay-id="wiki-save-overlay" aria-label="Close">\u2715</button></div><div class="wiki-edit-modal-body wiki-ed-fields"><label>' + reasonHint + '<textarea id="wiki-save-reason" class="wiki-input wiki-textarea" rows="3" placeholder="' + reasonPlaceholder + '"></textarea></label></div><div class="wiki-edit-modal-footer"><button type="button" class="btn btn-secondary" data-click="wiki.save.close-overlay" data-overlay-id="wiki-save-overlay">Cancel</button><button type="button" class="btn btn-primary" data-click="wiki.save.submit">' + actionLabel + '</button></div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiExecuteSaveBlocks = async function () {
  if (isWikiOffline()) {
    toast('Could not save while offline. Your draft is still on this device.', 'error');
    return;
  }
  const reasonInput = document.getElementById('wiki-save-reason');
  if (!reasonInput) return;
  var reason = reasonInput.value;

  const page = getActiveWikiPage();
  if (!page || !page.id) { toast('No page is open.', 'error'); return; }

  var overlay = document.getElementById('wiki-save-overlay');
  var trusted = overlay && overlay.dataset.wikiTrusted === '1';

  if (!trusted && (!reason || !reason.trim())) { toast('Change reason is required.', 'error'); return; }

  var blocks = getActiveWikiBlocks();
  blocks = blocks.filter(function (b) { return b.type !== '_mobilePicker'; });

  var baseVersion = page.version;

  // Raw fetch (not api()): api() collapses every non-OK response to null, so
  // a 409 version conflict cannot be told apart from a generic failure here.
  var url, payload;
  if (trusted) {
    url = '/api/wiki/pages/' + encodeURIComponent(page.id);
    payload = {
      content_blocks: blocks,
      content: JSON.stringify(blocks),
      reason: (reason || '').trim(),
      expected_version: baseVersion
    };
  } else {
    url = '/api/wiki/pages/' + encodeURIComponent(page.id) + '/edit-request';
    payload = {
      new_content_blocks: blocks,
      new_content: JSON.stringify(blocks),
      reason: reason.trim(),
      base_version: baseVersion
    };
  }

  var submitBtn = overlay ? overlay.querySelector('[data-click="wiki.save.submit"]') : null;
  if (submitBtn) submitBtn.disabled = true;

  var res, data;
  try {
    res = await fetch(url, {
      method: trusted ? 'PUT' : 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    data = await res.json().catch(function () { return {}; });
  } catch (err) {
    toast('Could not reach the server. Your draft is still saved on this device.', 'error');
    if (submitBtn) submitBtn.disabled = false;
    return;
  }

  if (res.status === 401) {
    var here = window.location.pathname + window.location.search + window.location.hash;
    window.location.href = '/auth/login?next=' + encodeURIComponent(here === '/' ? '/' : here);
    return;
  }

  if (res.status === 409) {
    // Keep the draft and stay in edit mode: nothing was overwritten.
    wikiCloseOverlay('wiki-save-overlay');
    showWikiConflictBanner(data.current_version, data.base_version !== undefined ? data.base_version : baseVersion);
    return;
  }

  if (!res.ok || !data.success) {
    toast(data.error || (trusted ? 'Failed to publish changes' : 'Failed to submit edit'), 'error');
    if (submitBtn) submitBtn.disabled = false;
    return;
  }

  wikiCloseOverlay('wiki-save-overlay');
  if (trusted) {
    if (data.version !== undefined && data.version !== null) page.version = data.version;
    toast('Published. The live page is updated.', 'success');
  } else {
    toast('Edit submitted for review', 'success');
  }
  clearDraft(page.id);
  wikiExitEditMode();
};
