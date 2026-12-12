import { getActiveWikiPage, getActiveWikiBlocks } from './state.js';
import { api, toast, showConfirmDialog, showPromptDialog } from './context.js';
import { wikiExitEditMode } from './editor.js';
import { clearDraft } from './editor/auto-save.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.save.close-overlay': function (el) {
    document.getElementById(el.dataset.overlayId)?.remove();
  },
  'wiki.save.submit': function () { window.wikiExecuteSaveBlocks(); }
});

window.wikiSaveBlocks = function() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-save-overlay';
  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:400px;"><div class="wiki-edit-modal-header"><h3>Submit edit</h3><button class="btn btn-secondary btn-sm" data-click="wiki.save.close-overlay" data-overlay-id="wiki-save-overlay">\u2715</button></div><div class="wiki-edit-modal-body wiki-ed-fields"><label>Describe your changes (required)<textarea id="wiki-save-reason" class="wiki-input wiki-textarea" rows="3" placeholder="e.g. Added section on GvG builds"></textarea></label></div><div class="wiki-edit-modal-footer"><button class="btn btn-secondary" data-click="wiki.save.close-overlay" data-overlay-id="wiki-save-overlay">Cancel</button><button class="btn btn-primary" data-click="wiki.save.submit">Submit edit</button></div></div>';
  document.body.appendChild(overlay);
};

window.wikiExecuteSaveBlocks = async function() {
  const reasonInput = document.getElementById('wiki-save-reason');
  if (!reasonInput) return;
  var reason = reasonInput.value;
  if (!reason || !reason.trim()) { toast('Change reason is required.', 'error'); return; }

  const page = getActiveWikiPage();
  var blocks = getActiveWikiBlocks();
  blocks = blocks.filter(function(b) { return b.type !== '_mobilePicker'; });

  var latestPage = await api('/api/wiki/pages/' + page.slug);
  if (latestPage && latestPage.version !== page.version) {
    var proceed = await showConfirmDialog(
      'This page has been updated by someone else since you started editing.<br><br>' +
      'Their version: v' + latestPage.version + '<br>' +
      'Your base version: v' + page.version + '<br><br>' +
      'Continue submitting your changes?'
    );
    if (!proceed) return;
  }

  const res = await api('/api/wiki/pages/' + page.id + '/edit-request', {
    method: 'POST',
    body: JSON.stringify({
      new_content_blocks: blocks,
      new_content: JSON.stringify(blocks),
      reason: reason.trim()
    })
  });

  if (res?.success) {
    document.getElementById('wiki-save-overlay')?.remove();
    toast('Edit submitted for review', 'success');
    clearDraft(page.id);
    wikiExitEditMode();
  } else {
    toast(res?.error || 'Failed to submit edit', 'error');
  }
};
