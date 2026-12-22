import { registry } from './blocks/registry.js';
import { getActiveWikiPage, getActiveWikiBlocks, setActiveWikiBlocks, getWikiEditMode, setWikiEditMode, getWikiUserRole } from './state.js';
import { wikiEscape, isWikiRouteActive, wikiAttachOverlay, wikiCloseOverlay, wikiInitIcons } from './helpers.js';
import { $, toast, showConfirmDialog } from './context.js';
import { createRenderContext, wikiRenderBlockWithContext, wikiRenderBlocks, wikiInitLazyBlocks } from './render.js';
import { pushHistory, undo, redo, clearHistory } from './editor/core.js';
import { showSlashMenu, hideSlashMenu } from './editor/slash-commands.js';
import { scheduleAutoSave, loadDraft, clearDraft, hasDraft, showDraftSavedIndicator } from './editor/auto-save.js';
import { isWikiOffline } from './offline-cache.js';
import { initKeyboardShortcuts } from './editor/keyboard.js';
import { wikiInitDragDropUpload, wikiPasteImageHandler } from './media-library.js';
import { initInlineEditor, isInlineType, getActiveInlineIndex, wikiEditBlockInline, wikiSaveBlockInline, wikiCancelBlockInline } from './editor/inline-editor.js';
import { showFormattingToolbar, hideFormattingToolbar } from './editor/formatting-toolbar.js';
import { esc, validateJsonContent as sharedValidate, generateDiff, getMediaField } from './json-editor-shared.js';
import { delegate } from '../js/delegated.js';
import { loadAce } from '../js/wiki-vendor.js';
import { moreMenu, confirmAction } from '../js/ui-kit.js';

function showBlockEditTab(tab) {
  var content = document.getElementById('wiki-edit-tab-content');
  var appearance = document.getElementById('wiki-edit-tab-appearance');
  if (content) content.style.display = tab === 'content' ? 'block' : 'none';
  if (appearance) appearance.style.display = tab === 'appearance' ? 'block' : 'none';
}

delegate('click', {
  'wiki.editor.close-draft': () => {
    wikiCloseOverlay('wiki-draft-overlay');
  },
  'wiki.editor.load-draft': () => {
    window.wikiLoadDraftAndEdit();
  },
  'wiki.editor.reset-draft': () => {
    window.wikiResetDraftAndEdit();
  },
  'wiki.editor.add-block': (el) => {
    window.wikiAddBlock(el.dataset.blockType);
  },
  'wiki.editor.exit': () => {
    window.wikiExitEditMode();
  },
  'wiki.editor.undo': () => {
    window.wikiUndo();
  },
  'wiki.editor.redo': () => {
    window.wikiRedo();
  },
  'wiki.editor.save': () => {

    if (jsonMode) window.wikiJsonShowDiff();
    else window.wikiSaveBlocks();
  },
  'wiki.editor.toggle-json': () => {
    window.wikiToggleJsonMode();
  },
  'wiki.editor.json-help': () => {
    window.wikiShowJsonStructureHelp();
  },
  'wiki.editor.clear-draft': () => {
    window.wikiClearDraftBtn();
  },
  'wiki.editor.tab-content': () => {
    showBlockEditTab('content');
  },
  'wiki.editor.tab-appearance': () => {
    showBlockEditTab('appearance');
  },
  'wiki.editor.close-block-modal': () => {
    wikiCloseOverlay('wiki-block-edit-overlay');
  },
  'wiki.editor.save-block': (el) => {
    window.wikiSaveBlockEdit(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.editor.add-block-at-index': (el) => {
    window.wikiAddBlock(el.dataset.blockType, window.wikiInsertIndex);
  },
  'wiki.editor.insert-side': (el) => {
    window.wikiDoInsertSide(el.dataset.blockType, parseInt(el.dataset.blockIndex, 10), el.dataset.side);
  },
  'wiki.editor.close-json-diff': () => {
    wikiCloseOverlay('wiki-json-diff-overlay');
  },
  'wiki.editor.json-submit': () => {
    window.wikiJsonSubmitEdit();
  },
  'wiki.editor.browse-media': () => {
    window.wikiOpenMediaLibrary(function(media) {
      // Insert the image with its media data already set, then open the
      // block editor on that exact block (top-level or nested).
      window.wikiAddBlock('image', null, { src: media.url, alt: media.filename || '' });
    });
  },
});
delegate('change', {
  'wiki.editor.media-upload': (el, event) => {
    window.handleJsonMediaUpload(event, el.dataset.blockId, el.dataset.parentId, parseInt(el.dataset.mediaIndex, 10));
  },
});

var editorInitialized = false;
var selectedBlockIndices = new Set();
var clipboard = [];
var lastClickedIndex = -1;
var activeDropIndicator = null;
var insertModeActive = false;
var insertObserver = null;
var pendingInsertIndex = null;
var pendingInsertPath = null;

function resolveNestedContainer(blocks, segs) {
  var cur = blocks;
  if (!segs || !segs.length) return cur;
  for (var s = 0; s < segs.length; s++) {
    var seg = segs[s];
    var blk = cur[seg.b];
    if (!blk) return null;
    if (!blk.data) blk.data = {};
    var arr;
    if (seg.k == null) {
      if (!blk.data.blocks) blk.data.blocks = [];
      arr = blk.data.blocks;
    } else {
      if (!blk.data[seg.k]) blk.data[seg.k] = [];
      if (!blk.data[seg.k][seg.i]) blk.data[seg.k][seg.i] = { blocks: [] };
      if (!blk.data[seg.k][seg.i].blocks) blk.data[seg.k][seg.i].blocks = [];
      arr = blk.data[seg.k][seg.i].blocks;
    }
    cur = arr;
  }
  return cur;
}

function resolveNestedBlock(blocks, path, index) {
  if (!path || !path.length) return blocks[index];
  var arr = resolveNestedContainer(blocks, path);
  return arr ? arr[index] : null;
}

function parseBlockPath(el) {
  var raw = el && el.getAttribute ? el.getAttribute('data-block-path') : null;
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : null;
  } catch (e) {
    return null;
  }
}


var jsonMode = false;
var jsonAceEditor = null;
var jsonOriginalBlocks = [];

window._getActiveWikiBlocks = getActiveWikiBlocks;
window._setActiveWikiBlocks = setActiveWikiBlocks;
window._getActiveWikiPage = getActiveWikiPage;

window.wikiPositionDropdown = function(menu, btn) {
  if (!menu || !btn) return;
  document.body.appendChild(menu);
  menu.style.position = 'fixed';
  menu.style.zIndex = '999999';
  menu.style.marginTop = '0';

  var rect = btn.getBoundingClientRect();
  var top = rect.bottom + 4;
  var left = rect.left;

  var prevDisplay = menu.style.display;
  var prevVis = menu.style.visibility;
  if (!menu.classList.contains('wiki-dropdown-open')) {
    menu.style.visibility = 'hidden';
    menu.style.display = 'block';
  }

  menu.style.top = top + 'px';
  menu.style.left = left + 'px';

  var menuRect = menu.getBoundingClientRect();

  if (!menu.classList.contains('wiki-dropdown-open')) {
    menu.style.visibility = prevVis;
    menu.style.display = prevDisplay;
  }

  if (menuRect.bottom > window.innerHeight) {
    var upTop = rect.top - menuRect.height - 4;
    if (upTop > 0) menu.style.top = upTop + 'px';
  }

  if (menuRect.right > window.innerWidth) {
    menu.style.left = (window.innerWidth - menuRect.width - 10) + 'px';
  }
};

window.wikiCheckDraftAndEdit = function() {
  var page = getActiveWikiPage();
  if (!page || !page.id) { wikiEnterEditMode(); return; }
  var hasDraftVal = hasDraft(page.id);
  if (!hasDraftVal) { wikiEnterEditMode(); return; }
  var draft = loadDraft(page.id);
  if (!draft) { wikiEnterEditMode(); return; }
  if (document.getElementById('wiki-draft-overlay')) wikiCloseOverlay('wiki-draft-overlay');
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-draft-overlay';
  var mins = Math.round((Date.now() - draft.savedAt) / 60000);
  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:420px;"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Draft Found</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.editor.close-draft" aria-label="Close">\u2715</button></div><div class="wiki-edit-modal-body" style="padding:16px;"><p style="margin-bottom:12px;color:var(--ds-text-muted);font-size:14px;">You have an unsaved draft from ' + (mins < 1 ? 'less than a minute' : mins + ' minutes') + ' ago.</p><div style="display:flex;flex-direction:column;gap:8px;"><button type="button" class="btn btn-primary" data-click="wiki.editor.load-draft" style="width:100%;">Continue Editing Draft</button><button type="button" class="btn btn-secondary" data-click="wiki.editor.reset-draft" style="width:100%;">Reset Draft & Start Fresh</button><button type="button" class="btn btn-secondary" data-click="wiki.editor.close-draft" style="width:100%;">Cancel</button></div></div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiLoadDraftAndEdit = function() {
  var page = getActiveWikiPage();
  if (!page || !page.id) return;
  var draft = loadDraft(page.id);
  if (draft && draft.blocks) {
    setActiveWikiBlocks(draft.blocks);
  }
  wikiCloseOverlay('wiki-draft-overlay');
  wikiEnterEditMode();
};

window.wikiResetDraftAndEdit = function() {
  var page = getActiveWikiPage();
  if (page && page.id) clearDraft(page.id);
  wikiCloseOverlay('wiki-draft-overlay');
  wikiEnterEditMode();
};

window.wikiClearDraftBtn = async function() {
  var confirmed = await confirmAction({
    title: 'Clear draft?',
    body: 'Discard your unsaved draft on this device? This cannot be undone.',
    confirmLabel: 'Clear Draft',
    danger: true
  });
  if (confirmed) {
    if (!isWikiRouteActive()) return;
    var page = getActiveWikiPage();
    if (page && page.id) clearDraft(page.id);
    wikiExitEditMode();
  }
};

export function wikiEnterEditMode() {
  if (isWikiOffline()) {
    toast('Editing is paused while offline. Your draft is kept on this device.', 'warning');
    return;
  }
  setWikiEditMode(true);
  clearHistory();
  pushHistory(getActiveWikiBlocks());

  const contentArea = $('wiki-content');
  if (!contentArea) return;
  contentArea.classList.add('wiki-editing');

  var wikiBody = contentArea.querySelector('.wiki-body');
  if (wikiBody) {
    wikiBody.classList.remove('wiki-readonly');
    wikiBody.classList.add('wiki-flow-edit-target');
  }



  var readonlyEls = contentArea.querySelectorAll('.wiki-edit-bar.wiki-readonly');
  for (var i = 0; i < readonlyEls.length; i++) readonlyEls[i].style.display = 'none';
  var els = contentArea.querySelectorAll('.wiki-editable');
  for (i = 0; i < els.length; i++) els[i].style.display = '';

  var existingSidebar = document.getElementById('wiki-edit-sidebar');
  if (existingSidebar) existingSidebar.remove();
  var sidebarHtml = wikiRenderEditSidebar(getActiveWikiBlocks());
  var leftSidebar = document.getElementById('wiki-left-sidebar');
  var sidebarParent;
  if (leftSidebar && window.getComputedStyle(leftSidebar).position !== 'fixed') {


    leftSidebar.classList.add('wiki-left-sidebar-editing');
    sidebarParent = leftSidebar;
    sidebarParent.insertAdjacentHTML('beforeend', sidebarHtml);
  } else {


    sidebarParent = contentArea;
    sidebarParent.insertAdjacentHTML('afterbegin', sidebarHtml);
  }
  remountEditSidebar();
  initSidebarRemountListener();

  var sidebarAddBtn = document.getElementById('wiki-add-block-btn');
  var sidebarDropdown = document.getElementById('wiki-add-block-dropdown');
  if (sidebarAddBtn && sidebarDropdown) {
    sidebarAddBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      window.wikiPositionDropdown(sidebarDropdown, sidebarAddBtn);
      sidebarDropdown.classList.toggle('wiki-dropdown-open');
      toggleInsertMode(sidebarDropdown.classList.contains('wiki-dropdown-open'));
    });
  }

  selectedBlockIndices.clear();
  lastClickedIndex = -1;

  wikiRenderEditBlocks();

  var editPage = getActiveWikiPage();
  if (editPage && editPage.id) {
    var savedDraft = loadDraft(editPage.id);
    if (savedDraft) showDraftSavedIndicator(savedDraft.savedAt);
  }

  if (!editorInitialized) {
    initKeyboardShortcuts();
    initSlashCommandListener();
    initMediaHandlers();
    initCopyPasteListeners();
    initInlineEditor();
    initFormattingToolbar();
    attachClickSelectionHandlers($('wiki-content'));
    document.addEventListener('click', function(e) {
      if (e.target.closest('.wiki-insert-point-btn')) return;
      if (e.target.closest('#wiki-mobile-picker-sheet') || e.target.closest('#wiki-mobile-picker-overlay')) return;
      if (e.target.closest('.wiki-edit-sidebar')) return;
      var dropdown = document.getElementById('wiki-add-block-dropdown');
      var btn = document.getElementById('wiki-add-block-btn');
      if (dropdown && btn && !dropdown.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
        dropdown.classList.remove('wiki-dropdown-open');
        toggleInsertMode(false);
      }
      var inlineDropdown = document.getElementById('wiki-inline-add-dropdown');
      var inlineBtn = document.getElementById('wiki-inline-add-btn');
      if (inlineDropdown && inlineBtn && !inlineDropdown.contains(e.target) && e.target !== inlineBtn) {
        inlineDropdown.classList.remove('wiki-dropdown-open');
      }
      if (!e.target.closest('.wiki-canvas-block') && !e.target.closest('.wiki-flow-block-wrap') && !e.target.closest('.wiki-dropdown') && !e.target.closest('#wiki-mobile-picker-sheet')) {
        removeInsertMenus();
      }
    });
    initDropdownHoverPreviews();

    var contentScroll = document.querySelector('.wiki-content-scroll');
    if (contentScroll) {
      contentScroll.addEventListener('scroll', function() {
        removeInsertMenus();
        var dropdown = document.getElementById('wiki-add-block-dropdown');
        if (dropdown) dropdown.classList.remove('wiki-dropdown-open');
      }, { passive: true });
    }

    editorInitialized = true;
  }

  document.addEventListener('wiki-blocks-changed', onBlocksChanged);
}







function remountEditSidebar() {
  if (!getWikiEditMode()) return;
  var sidebar = document.getElementById('wiki-edit-sidebar');
  if (!sidebar) return;
  var leftSidebar = document.getElementById('wiki-left-sidebar');
  var contentArea = $('wiki-content');
  if (!leftSidebar || !contentArea) return;
  var isDrawer = window.getComputedStyle(leftSidebar).position === 'fixed';
  if (!isDrawer) {
    if (sidebar.parentElement !== leftSidebar) {
      leftSidebar.classList.add('wiki-left-sidebar-editing');
      leftSidebar.appendChild(sidebar);
    }
  } else {
    leftSidebar.classList.remove('wiki-left-sidebar-editing');
    if (sidebar.parentElement !== contentArea) {
      contentArea.insertBefore(sidebar, contentArea.firstChild);
    }
  }
}

var _sidebarRemountListenerAttached = false;
function initSidebarRemountListener() {
  if (_sidebarRemountListenerAttached) return;
  _sidebarRemountListenerAttached = true;
  var remountTimer = null;
  window.addEventListener('resize', function() {
    clearTimeout(remountTimer);
    remountTimer = setTimeout(remountEditSidebar, 150);
  }, { passive: true });
}

function initDropdownHoverPreviews() {
  var hoverTimer = null;
  var previewPane = document.createElement('div');
  previewPane.className = 'wiki-dropdown-hover-preview';
  document.body.appendChild(previewPane);

  document.addEventListener('mouseover', function(e) {
    if (e.target && e.target.classList && e.target.classList.contains('wiki-dropdown-item')) {
      var type = e.target.getAttribute('data-block-type');
      if (!type) return;

      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(function() {
        var rect = e.target.getBoundingClientRect();
        var getExampleDataForType = function(t) {
          var defaults = registry.defaults(t) || {};
          var examples = {
            'text': { text: 'This is an example paragraph. It demonstrates how standard text and typography will look when you add content to this block.' },
            'title': { text: 'Example Heading', level: 'h2' },
            'warning': { text: 'This is an important warning message that draws the user\'s attention to critical information.' },
            'callout': { title: 'Pro Tip', text: 'Callouts are great for highlighting tips, notes, or extra context.' },
            'stat_card': { title: 'Total Power', value: '9,001', subtitle: 'Over 9000!' },
            'skill': { name: 'Fireball', cost: '50 Mana', desc: 'Hurls a massive sphere of fire that deals area damage.', icon: '' },
            'gear': { name: 'Legendary Broadsword', type: 'Weapon', stats: 'Damage: +150\nSpeed: Fast', rarity: 'legendary' },
            'build': { title: 'Pyromancer DPS Build', class: 'Mage', author: 'WikiTeam' },
            'patch_note': { version: 'v1.2.0', date: 'Today', notes: 'Added new features.\nFixed some bugs.' },
            'progress': { label: 'Overall Completion', value: 75, color: 'var(--green)' },
            'image': { url: 'https://via.placeholder.com/400x200/2a2a35/818cf8?text=Example+Image', caption: 'An example image' },
            'columns': { left: 'Left column content...', right: 'Right column content...' }
          };
          return Object.assign({}, defaults, examples[t] || {});
        };

        var dummyData = getExampleDataForType(type);
        var html = '';
        try {
          html = registry.render(type, dummyData, { readOnly: true, depth: 0, path: [-1] });
        } catch (err) {
          html = '<div class="wiki-muted">Preview error</div>';
        }

        previewPane.innerHTML = '<div class="wiki-block wiki-block-' + type + '">' + html + '</div>';


        var leftPos = rect.left - 365;
        if (leftPos < 10) leftPos = rect.right + 15;



        var maxLeft = window.innerWidth - (previewPane.offsetWidth || 350) - 10;
        if (maxLeft < 10) maxLeft = 10;
        if (leftPos > maxLeft) leftPos = maxLeft;
        if (leftPos < 10) leftPos = 10;


        var paneHeight = previewPane.offsetHeight || 200;
        var topPos = rect.top - 20;
        if (topPos + paneHeight > window.innerHeight) {
           topPos = window.innerHeight - paneHeight - 20;
        }

        previewPane.style.left = leftPos + 'px';
        previewPane.style.top = Math.max(10, topPos) + 'px';
        previewPane.classList.add('wiki-preview-visible');
      }, 150);
    }
  });

  document.addEventListener('mouseout', function(e) {
    if (e.target && e.target.classList && e.target.classList.contains('wiki-dropdown-item')) {
      clearTimeout(hoverTimer);

      hoverTimer = setTimeout(function() {
        previewPane.classList.remove('wiki-preview-visible');
      }, 50);
    }
  });
}

export function wikiExitEditMode() {
  setWikiEditMode(false);
  var draftIndicator = document.getElementById('wiki-autosave-indicator');
  if (draftIndicator) draftIndicator.style.display = 'none';
  document.removeEventListener('wiki-blocks-changed', onBlocksChanged);
  hideSlashMenu();
  hideFormattingToolbar();
  toggleInsertMode(false);
  selectedBlockIndices.clear();
  lastClickedIndex = -1;
  removeDropIndicators();
  var editContainer = document.getElementById('wiki-edit-container');
  if (editContainer) editContainer.remove();
  var editSidebar = document.getElementById('wiki-edit-sidebar');
  if (editSidebar) editSidebar.remove();
  var sidebarDropdown = document.getElementById('wiki-add-block-dropdown');
  if (sidebarDropdown) sidebarDropdown.remove();
  var leftSidebar = document.getElementById('wiki-left-sidebar');
  if (leftSidebar) leftSidebar.classList.remove('wiki-left-sidebar-editing');
  const contentArea = $('wiki-content');
  if (!contentArea) return;
  contentArea.classList.remove('wiki-editing');
  var wikiBody = contentArea.querySelector('.wiki-body');
  if (wikiBody) {
    wikiBody.classList.remove('wiki-flow-edit-target');
    wikiBody.classList.add('wiki-readonly');
  }
  var els = contentArea.querySelectorAll('.wiki-readonly');
  for (var i = 0; i < els.length; i++) els[i].style.display = '';
  els = contentArea.querySelectorAll('.wiki-editable');
  for (i = 0; i < els.length; i++) els[i].style.display = 'none';
  var page = getActiveWikiPage();
  if (page) {
    import('./page-loader.js').then(function(mod) {
      if (!isWikiRouteActive()) return;
      if (mod.wikiLoadPageContent) mod.wikiLoadPageContent(page);
    });
  }
}

function onBlocksChanged() {
  wikiRenderEditBlocks();
}

function removeDropIndicators() {
  if (activeDropIndicator) {
    activeDropIndicator.remove();
    activeDropIndicator = null;
  }
  document.querySelectorAll('.wiki-drop-indicator').forEach(function(el) { el.remove(); });
}

function showDropIndicator(targetBlock, position) {
  removeDropIndicators();
  var indicator = document.createElement('div');
  indicator.className = 'wiki-drop-indicator';
  var wrap = targetBlock.closest('.wiki-block-insert-wrap');
  var insertTarget = wrap || targetBlock;
  if (position === 'top') {
    indicator.style.top = '0';
    indicator.style.left = '0';
    indicator.style.right = '0';
    insertTarget.style.marginTop = '4px';
    insertTarget.style.marginBottom = '';
    insertTarget.parentNode.insertBefore(indicator, insertTarget);
  } else {
    indicator.style.bottom = '0';
    indicator.style.left = '0';
    indicator.style.right = '0';
    insertTarget.style.marginBottom = '4px';
    insertTarget.style.marginTop = '';
    insertTarget.parentNode.insertBefore(indicator, insertTarget.nextSibling);
  }
  activeDropIndicator = indicator;
}

function clearBlockMargins() {
  document.querySelectorAll('.wiki-block').forEach(function(b) {
    b.style.marginTop = '';
    b.style.marginBottom = '';
  });
  document.querySelectorAll('.wiki-block-insert-wrap').forEach(function(b) {
    b.style.marginTop = '';
    b.style.marginBottom = '';
  });
}

function getBlockIndicesFromEvent(e) {
  var block = findBlockFromEvent(e);
  if (!block) return null;
  return parseInt(block.dataset.blockIndex);
}

function isInRange(idx, set) {
  if (set.size === 0) return false;
  var min = Math.min.apply(null, Array.from(set));
  var max = Math.max.apply(null, Array.from(set));
  return idx >= min && idx <= max;
}

function updateSelectionVisuals() {
  var container = $('wiki-content');
  if (!container) return;
  container.querySelectorAll('.wiki-canvas-block, .wiki-flow-block-wrap').forEach(function(el) {
    var idx = parseInt(el.dataset.blockIndex);
    if (selectedBlockIndices.has(idx)) {
      el.classList.add('wiki-canvas-block-selected');
    } else {
      el.classList.remove('wiki-canvas-block-selected');
    }
  });
}

function toggleBlockSelection(idx, e) {
  if (e.shiftKey && lastClickedIndex >= 0) {
    var start = Math.min(lastClickedIndex, idx);
    var end = Math.max(lastClickedIndex, idx);
    if (!e.ctrlKey && !e.metaKey) {
      selectedBlockIndices.clear();
    }
    for (var i = start; i <= end; i++) {
      selectedBlockIndices.add(i);
    }
  } else if (e.ctrlKey || e.metaKey) {
    if (selectedBlockIndices.has(idx)) {
      selectedBlockIndices.delete(idx);
    } else {
      selectedBlockIndices.add(idx);
    }
  } else {
    selectedBlockIndices.clear();
    selectedBlockIndices.add(idx);
  }
  lastClickedIndex = idx;
  updateSelectionVisuals();
}

var _editRenderPending = false;
export function wikiRenderEditBlocks() {
  if (_editRenderPending) return;
  _editRenderPending = true;
  var done = false;
  function finish() {
    if (done) return;
    done = true;
    _editRenderPending = false;
    clearTimeout(fallbackTimer);
    if (!isWikiRouteActive()) return;
    _doRenderEditBlocks();
  }
  requestAnimationFrame(finish);




  var fallbackTimer = setTimeout(finish, 250);
}

function _doRenderEditBlocks() {
  const blocks = getActiveWikiBlocks();

  var contentArea = $('wiki-content');
  if (!contentArea) return;

  var readBody = document.getElementById('wiki-body-read');
  if (readBody) {
    readBody.innerHTML = wikiRenderBlocks(blocks, false);
    readBody.classList.remove('wiki-readonly');
    readBody.classList.add('wiki-editable');
    if (insertModeActive) readBody.classList.add('wiki-insert-mode');
  } else {
    var wikiBody = contentArea.querySelector('.wiki-body');
    if (wikiBody) {
      wikiBody.innerHTML = wikiRenderBlocks(blocks, false);
      if (insertModeActive) wikiBody.classList.add('wiki-insert-mode');
    }
  }

  var sidebarCount = document.getElementById('wiki-edit-block-count');
  if (sidebarCount) {
    sidebarCount.textContent = (blocks ? blocks.length : 0) + ' block' + (blocks && blocks.length !== 1 ? 's' : '');
  }

  attachFlowDragHandlers(contentArea);
  attachFlowResizeHandlers(contentArea);

  if (insertModeActive) startInsertObserver();



  wikiInitLazyBlocks(contentArea);
  wikiInitIcons(contentArea);

  scheduleAutoSave();
}

function findBlockFromEvent(e) {
  var canvasBlock = e.target.closest('.wiki-canvas-block');
  if (canvasBlock) return canvasBlock;
  var flowWrap = e.target.closest('.wiki-flow-block-wrap');
  if (flowWrap) return flowWrap;
  var blockEl = e.target.closest('.wiki-block');
  if (blockEl) return blockEl;
  return null;
}

function findBlockIndexFromEvent(e) {
  var canvasBlock = e.target.closest('.wiki-canvas-block');
  if (canvasBlock) return parseInt(canvasBlock.dataset.blockIndex);
  var flowWrap = e.target.closest('.wiki-flow-block-wrap');
  if (flowWrap) return parseInt(flowWrap.dataset.blockIndex);
  var blockEl = e.target.closest('.wiki-block');
  if (blockEl) return parseInt(blockEl.dataset.blockIndex);
  return -1;
}

var autoScrollInterval = null;
function getAutoScrollContainer() {
  var contentArea = $('wiki-content');
  var el = contentArea;
  while (el && el.scrollHeight <= el.clientHeight + 1) {
    el = el.parentElement;
  }
  return el || document.scrollingElement || document.documentElement;
}
function startAutoScroll(e) {
  stopAutoScroll();
  var scrollEl = getAutoScrollContainer();
  if (!scrollEl || scrollEl.scrollHeight <= scrollEl.clientHeight + 1) return;
  var y = e.clientY;
  var h = window.innerHeight;
  var zone = 60;
  var speed = 0;
  if (y < zone) speed = -Math.max(2, Math.round((zone - y) / 5));
  else if (y > h - zone) speed = Math.max(2, Math.round((y - (h - zone)) / 5));
  if (speed) {


    autoScrollInterval = setInterval(function() {
      scrollEl.scrollTop += speed;
    }, 16);
  }
}
function stopAutoScroll() {
  if (autoScrollInterval) { clearInterval(autoScrollInterval); autoScrollInterval = null; }
}

function autoAssignLayout(blocks) {
  var editContainer = document.getElementById('wiki-edit-container');
  var canvasWidth = editContainer ? editContainer.offsetWidth - 40 : 760;
  if (canvasWidth < 200) canvasWidth = 760;
  var y = 20;
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    if (!block.data) block.data = {};
    if (!block.data.layout) {
      block.data.layout = { x: 20, y: y, w: canvasWidth, h: null, z: 0 };
      y += 180;
    } else {
      if (block.data.layout.x == null) block.data.layout.x = 20;
      if (block.data.layout.y == null) block.data.layout.y = y;
      if (block.data.layout.w == null) block.data.layout.w = canvasWidth;
      y = block.data.layout.y + (block.data.layout.h || 150) + 20;
    }
  }
}

function snapToGrid(val) {
  return Math.round(val / 20) * 20;
}

function attachDragHandlers(container) {
  var canvas = container.querySelector('.wiki-canvas');
  if (!canvas) return;

  container.querySelectorAll('.wiki-block-drag').forEach(function(handle) {
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      e.stopPropagation();

      var blockIndex = parseInt(handle.dataset.blockIndex);
      var blocks = getActiveWikiBlocks();
      var block = blocks[blockIndex];
      if (!block) return;

      var canvasBlock = handle.closest('.wiki-canvas-block');
      if (!canvasBlock) return;

      var canvasRect = canvas.getBoundingClientRect();
      var startX = e.clientX;
      var startY = e.clientY;
      var layout = block.data.layout || {};
      var startLeft = layout.x || 0;
      var startTop = layout.y || 0;
      var useSnap = !e.shiftKey;
      var isMultiDrag = selectedBlockIndices.has(blockIndex) && selectedBlockIndices.size > 1;
      var dragOffsets = [];

      if (isMultiDrag) {
        selectedBlockIndices.forEach(function(idx) {
          if (idx === blockIndex) return;
          var otherBlock = blocks[idx];
          if (otherBlock && otherBlock.data && otherBlock.data.layout) {
            dragOffsets.push({
              index: idx,
              dx: otherBlock.data.layout.x - startLeft,
              dy: otherBlock.data.layout.y - startTop
            });
          }
        });
      }

      var ghost = document.createElement('div');
      ghost.className = 'wiki-canvas-drop-ghost';
      ghost.textContent = (block.type || 'block').replace(/_/g, ' ');
      document.body.appendChild(ghost);

      canvasBlock.classList.add('wiki-canvas-dragging');
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';

      function onMove(ev) {
        var dx = ev.clientX - startX;
        var dy = ev.clientY - startY;
        var newX = startLeft + dx;
        var newY = startTop + dy;

        startAutoScroll(ev);

        if (useSnap) {
          newX = snapToGrid(newX);
          newY = snapToGrid(newY);
        }
        newX = Math.max(0, newX);
        newY = Math.max(0, newY);

        canvasBlock.style.left = newX + 'px';
        canvasBlock.style.top = newY + 'px';

        ghost.style.left = (ev.clientX + 12) + 'px';
        ghost.style.top = (ev.clientY + 12) + 'px';
        ghost.style.display = 'block';

        dragOffsets.forEach(function(d) {
          var otherEl = container.querySelector('.wiki-canvas-block[data-block-index="' + d.index + '"]');
          if (otherEl) {
            otherEl.style.left = (newX + d.dx) + 'px';
            otherEl.style.top = (newY + d.dy) + 'px';
          }
        });
      }

      function onUp() {
        stopAutoScroll();
        ghost.remove();
        canvasBlock.classList.remove('wiki-canvas-dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);

        var finalX = parseInt(canvasBlock.style.left) || 0;
        var finalY = parseInt(canvasBlock.style.top) || 0;

        if (!block.data.layout) block.data.layout = {};
        block.data.layout.x = finalX;
        block.data.layout.y = finalY;

        dragOffsets.forEach(function(d) {
          var otherBlock = blocks[d.index];
          if (otherBlock) {
            if (!otherBlock.data.layout) otherBlock.data.layout = {};
            otherBlock.data.layout.x = finalX + d.dx;
            otherBlock.data.layout.y = finalY + d.dy;
          }
        });

        setActiveWikiBlocks(blocks);
        pushHistory(blocks);
      }

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  });

  canvas.addEventListener('click', function(e) {
    if (e.target === canvas || e.target.classList.contains('wiki-canvas-grid')) {
      container.querySelectorAll('.wiki-canvas-block-selected').forEach(function(el) {
        el.classList.remove('wiki-canvas-block-selected');
      });
      selectedBlockIndices.clear();
      lastClickedIndex = -1;
    }
  });
}

function attachFlowDragHandlers(container) {
  if (!container) return;
  var contentArea = $('wiki-content');
  if (!contentArea) return;

  container.querySelectorAll('.wiki-block-drag').forEach(function(handle) {
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      e.stopPropagation();

      var blockIndex = parseInt(handle.dataset.blockIndex);
      var pathAttr = handle.getAttribute('data-block-path');
      var srcPath = null;
      if (pathAttr) { try { srcPath = JSON.parse(pathAttr); } catch (err) { srcPath = null; } }
      var isNested = srcPath && srcPath.length > 0;
      var srcPathJson = isNested ? JSON.stringify(srcPath) : null;

      var blocks = getActiveWikiBlocks();
      var block;
      var sourceArr = null;
      if (isNested) {
        sourceArr = resolveNestedContainer(blocks, srcPath);
        if (!sourceArr) return;
        block = sourceArr[blockIndex];
      } else {
        block = blocks[blockIndex];
      }
      if (!block) return;

      var flowWrap = handle.closest('.wiki-flow-block-wrap');
      var floatingBlock = handle.closest('.wiki-floating-block');
      var nestedBlock = handle.closest('.wiki-block');
      var targetEl = flowWrap || floatingBlock || nestedBlock;
      if (!targetEl) return;

      var isFloating = !isNested && block.data && block.data.layout && block.data.layout.mode === 'floating';

      if (isFloating) {
        attachFloatingDrag(e, blockIndex, targetEl, container);
        return;
      }

      var startY = e.clientY;
      var startRect = targetEl.getBoundingClientRect();
      var dragHeight = startRect.height;

      var ghost = document.createElement('div');
      ghost.className = 'wiki-canvas-drop-ghost';
      ghost.textContent = (block.type || 'block').replace(/_/g, ' ');
      ghost.style.width = startRect.width + 'px';
      document.body.appendChild(ghost);

      targetEl.classList.add('wiki-flow-dragging');
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';

      var dropTarget = null;
      var dropPosition = null;
      var cachedWraps = null;
      var lastCacheTime = 0;

      function clearDropIndicators() {
        container.querySelectorAll('.wiki-flow-block-dropzone').forEach(function(dz) {
          dz.classList.remove('wiki-flow-drop-active');
        });
        container.querySelectorAll('.wiki-flow-block-wrap').forEach(function(wrap) {
          wrap.classList.remove('wiki-flow-drop-above', 'wiki-flow-drop-below');
        });
      }

      function onMove(ev) {
        var dy = ev.clientY - startY;

        startAutoScroll(ev);

        ghost.style.left = (ev.clientX + 12) + 'px';
        ghost.style.top = (ev.clientY + 12) + 'px';
        ghost.style.display = 'block';

        clearDropIndicators();

        if (isNested) {
          var dzs = container.querySelectorAll('.wiki-flow-block-dropzone');
          var closestDzDist = Infinity;
          var closestDz = null;
          for (var d = 0; d < dzs.length; d++) {
            var dz = dzs[d];
            if (!dz.dataset.dropPath || dz.dataset.dropPath !== srcPathJson) continue;
            var dzRect = dz.getBoundingClientRect();
            var dzDist = Math.abs(ev.clientY - dzRect.top);
            if (dzDist < closestDzDist) {
              closestDzDist = dzDist;
              closestDz = dz;
            }
          }
          if (closestDz && closestDzDist < 40) {
            dropTarget = closestDz;
            dropPosition = 'drop';
            closestDz.classList.add('wiki-flow-drop-active');
          } else {
            dropTarget = null;
            dropPosition = null;
          }
          return;
        }

        var now = performance.now();
        if (!cachedWraps || now - lastCacheTime > 200) {
          cachedWraps = Array.from(container.querySelectorAll('.wiki-flow-block-wrap'));
          lastCacheTime = now;
        }
        var allWraps = cachedWraps;
        var closestDist = Infinity;
        var closestWrap = null;
        var closestPos = null;

        for (var i = 0; i < allWraps.length; i++) {
          var wrap = allWraps[i];
          var idx = parseInt(wrap.dataset.blockIndex);
          if (idx === blockIndex) continue;
          var rect = wrap.getBoundingClientRect();
          var midY = rect.top + rect.height / 2;
          var dist = Math.abs(ev.clientY - midY);
          if (dist < closestDist) {
            closestDist = dist;
            closestWrap = wrap;
            closestPos = ev.clientY < midY ? 'before' : 'after';
          }
        }

        if (closestWrap && closestDist < 80) {
          dropTarget = closestWrap;
          dropPosition = closestPos;
          if (closestPos === 'before') {
            closestWrap.classList.add('wiki-flow-drop-above');
          } else {
            closestWrap.classList.add('wiki-flow-drop-below');
          }
        } else {
          dropTarget = null;
          dropPosition = null;
        }
      }

      function onUp() {
        stopAutoScroll();
        ghost.remove();
        targetEl.classList.remove('wiki-flow-dragging');
        clearDropIndicators();
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);

        if (dropTarget && dropPosition) {
          if (isNested && sourceArr) {
            var targetArr = sourceArr;
            var nestInsertIdx = parseInt(dropTarget.dataset.dropIndex);
            var nestMoved = targetArr.splice(blockIndex, 1)[0];
            if (blockIndex < nestInsertIdx) nestInsertIdx--;
            targetArr.splice(nestInsertIdx, 0, nestMoved);
          } else {
            var targetIdx = parseInt(dropTarget.dataset.blockIndex);
            var movedBlock = blocks.splice(blockIndex, 1)[0];
            var insertIdx = targetIdx;
            if (blockIndex < targetIdx) insertIdx--;
            if (dropPosition === 'after') insertIdx++;
            blocks.splice(insertIdx, 0, movedBlock);
          }
          setActiveWikiBlocks(blocks);
          pushHistory(blocks);
          wikiRenderEditBlocks();
        }
      }

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  });
}

function attachFloatingDrag(e, blockIndex, targetEl, container) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[blockIndex];
  if (!block) return;

  var layout = block.data.layout || {};
  var startX = e.clientX;
  var startY = e.clientY;
  var startLeft = layout.x || 0;
  var startTop = layout.y || 0;
  var useSnap = !e.shiftKey;

  var ghost = document.createElement('div');
  ghost.className = 'wiki-canvas-drop-ghost';
  ghost.textContent = (block.type || 'block').replace(/_/g, ' ');
  document.body.appendChild(ghost);

  var snapGuide = document.createElement('div');
  snapGuide.className = 'wiki-snap-guide';
  snapGuide.style.display = 'none';
  document.body.appendChild(snapGuide);

  var snapIndicator = document.createElement('div');
  snapIndicator.className = 'wiki-snap-indicator';
  snapIndicator.style.display = 'none';
  document.body.appendChild(snapIndicator);

  targetEl.classList.add('wiki-canvas-dragging');
  document.body.style.cursor = 'grabbing';
  document.body.style.userSelect = 'none';

  var SNAP_THRESHOLD = 60;
  var snapTarget = null;
  var snapPosition = null;
  var lastValidX = startLeft;
  var lastValidY = startTop;
  var cachedWraps = null;
  var lastCacheTime = 0;

  function clearSnapGuides() {
    snapGuide.style.display = 'none';
    snapIndicator.style.display = 'none';
    container.querySelectorAll('.wiki-flow-block-wrap').forEach(function(wrap) {
      wrap.classList.remove('wiki-snap-target');
    });
  }

  function findSnapTarget(clientY) {
    var now = performance.now();
    if (!cachedWraps || now - lastCacheTime > 200) {
      cachedWraps = Array.from(container.querySelectorAll('.wiki-flow-block-wrap'));
      lastCacheTime = now;
    }
    var allWraps = cachedWraps;
    var closest = null;
    var closestDist = Infinity;
    var closestPos = null;

    for (var i = 0; i < allWraps.length; i++) {
      var wrap = allWraps[i];
      var rect = wrap.getBoundingClientRect();
      var topDist = Math.abs(clientY - rect.top);
      var bottomDist = Math.abs(clientY - rect.bottom);
      var midY = rect.top + rect.height / 2;
      var midDist = Math.abs(clientY - midY);

      if (topDist < closestDist && topDist < SNAP_THRESHOLD) {
        closestDist = topDist;
        closest = wrap;
        closestPos = 'before';
      }
      if (bottomDist < closestDist && bottomDist < SNAP_THRESHOLD) {
        closestDist = bottomDist;
        closest = wrap;
        closestPos = 'after';
      }
      if (midDist < closestDist && midDist < SNAP_THRESHOLD) {
        closestDist = midDist;
        closest = wrap;
        closestPos = 'after';
      }
    }

    return closest ? { wrap: closest, position: closestPos, distance: closestDist } : null;
  }

  function onMove(ev) {



    _processFloatMove(ev);
  }

  function _processFloatMove(ev) {
    var dx = ev.clientX - startX;
    var dy = ev.clientY - startY;
    var newX = startLeft + dx;
    var newY = startTop + dy;

    startAutoScroll(ev);

    if (useSnap) {
      newX = snapToGrid(newX);
      newY = snapToGrid(newY);
    }
    newX = Math.max(0, newX);
    newY = Math.max(0, newY);

    targetEl.style.left = newX + 'px';
    targetEl.style.top = newY + 'px';

    var collision = findBarrierCollision(targetEl, container);
    if (collision) {
      targetEl.classList.add('wiki-barrier-collision');
      targetEl.style.left = lastValidX + 'px';
      targetEl.style.top = lastValidY + 'px';
    } else {
      targetEl.classList.remove('wiki-barrier-collision');
      lastValidX = newX;
      lastValidY = newY;
    }

    ghost.style.left = (ev.clientX + 12) + 'px';
    ghost.style.top = (ev.clientY + 12) + 'px';
    ghost.style.display = 'block';

    clearSnapGuides();
    snapTarget = null;
    snapPosition = null;

    var snap = findSnapTarget(ev.clientY);
    if (snap) {
      snapTarget = snap.wrap;
      snapPosition = snap.position;
      snap.wrap.classList.add('wiki-snap-target');

      var wrapRect = snap.wrap.getBoundingClientRect();
      var guideY = snap.position === 'before' ? wrapRect.top - 2 : wrapRect.bottom + 2;

      snapGuide.style.display = 'block';
      snapGuide.style.left = wrapRect.left + 'px';
      snapGuide.style.top = guideY + 'px';
      snapGuide.style.width = wrapRect.width + 'px';

      snapIndicator.style.display = 'block';
      snapIndicator.style.left = (ev.clientX + 20) + 'px';
      snapIndicator.style.top = (ev.clientY - 10) + 'px';
      snapIndicator.textContent = 'Drop to attach to flow';
    }
  }

  function onUp() {
    stopAutoScroll();
    ghost.remove();
    snapGuide.remove();
    snapIndicator.remove();
    clearSnapGuides();
    targetEl.classList.remove('wiki-canvas-dragging');
    targetEl.classList.remove('wiki-barrier-collision');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);

    if (snapTarget && snapPosition) {
      var targetIdx = parseInt(snapTarget.dataset.blockIndex);
      block.data.layout = { mode: 'flow' };
      blocks.splice(blockIndex, 1);
      var insertIdx = targetIdx;
      if (blockIndex < targetIdx) insertIdx--;
      if (snapPosition === 'after') insertIdx++;
      blocks.splice(insertIdx, 0, block);
      setActiveWikiBlocks(blocks);
      pushHistory(blocks);
      wikiRenderEditBlocks();
      toast('Block attached to flow', 'success');
      return;
    }

    var finalX = parseInt(targetEl.style.left) || 0;
    var finalY = parseInt(targetEl.style.top) || 0;

    if (!block.data.layout) block.data.layout = {};
    block.data.layout.x = finalX;
    block.data.layout.y = finalY;

    setActiveWikiBlocks(blocks);
    pushHistory(blocks);
  }

  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

function attachFlowResizeHandlers(container) {
  if (!container) return;
  container.querySelectorAll('.wiki-canvas-resize').forEach(function(handle) {
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      e.stopPropagation();

      var floatingBlock = handle.closest('.wiki-floating-block');
      if (!floatingBlock) return;
      var blockIndex = parseInt(floatingBlock.dataset.blockIndex);
      var direction = handle.dataset.direction;
      var blocks = getActiveWikiBlocks();
      var block = blocks[blockIndex];
      if (!block || !block.data) return;

      var layout = block.data.layout || {};
      var startX = e.clientX;
      var startY = e.clientY;
      var startLeft = layout.x || 0;
      var startTop = layout.y || 0;
      var startWidth = floatingBlock.offsetWidth;
      var startHeight = floatingBlock.offsetHeight;
      var useSnap = !e.shiftKey;
      var MIN_W = 80;
      var MIN_H = 60;

      floatingBlock.classList.add('wiki-canvas-resizing');
      document.body.style.cursor = direction + '-resize';
      document.body.style.userSelect = 'none';

      function onMove(ev) {
        var dx = ev.clientX - startX;
        var dy = ev.clientY - startY;
        var newLeft = startLeft;
        var newTop = startTop;
        var newWidth = startWidth;
        var newHeight = startHeight;

        if (direction.indexOf('e') !== -1) { newWidth = Math.max(MIN_W, startWidth + dx); }
        if (direction.indexOf('w') !== -1) { newWidth = Math.max(MIN_W, startWidth - dx); newLeft = startLeft + startWidth - newWidth; }
        if (direction.indexOf('s') !== -1) { newHeight = Math.max(MIN_H, startHeight + dy); }
        if (direction.indexOf('n') !== -1) { newHeight = Math.max(MIN_H, startHeight - dy); newTop = startTop + startHeight - newHeight; }

        if (useSnap) {
          newLeft = snapToGrid(newLeft);
          newTop = snapToGrid(newTop);
          newWidth = Math.max(MIN_W, snapToGrid(newWidth));
          newHeight = Math.max(MIN_H, snapToGrid(newHeight));
        }
        newLeft = Math.max(0, newLeft);
        newTop = Math.max(0, newTop);

        floatingBlock.style.left = newLeft + 'px';
        floatingBlock.style.top = newTop + 'px';
        floatingBlock.style.width = newWidth + 'px';
        floatingBlock.style.height = newHeight + 'px';
      }

      function onUp() {
        floatingBlock.classList.remove('wiki-canvas-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);

        var finalX = parseInt(floatingBlock.style.left) || 0;
        var finalY = parseInt(floatingBlock.style.top) || 0;
        var finalW = parseInt(floatingBlock.style.width) || startWidth;
        var finalH = parseInt(floatingBlock.style.height) || startHeight;

        if (!block.data.layout) block.data.layout = {};
        block.data.layout.x = finalX;
        block.data.layout.y = finalY;
        block.data.layout.w = finalW;
        block.data.layout.h = finalH;

        setActiveWikiBlocks(blocks);
        pushHistory(blocks);
      }

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  });
}
function attachResizeHandlers(container) {
  container.querySelectorAll('.wiki-canvas-resize').forEach(function(handle) {
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      e.stopPropagation();

      var canvasBlock = handle.closest('.wiki-canvas-block');
      if (!canvasBlock) return;
      var blockIndex = parseInt(canvasBlock.dataset.blockIndex);
      var direction = handle.dataset.direction;
      var blocks = getActiveWikiBlocks();
      var block = blocks[blockIndex];
      if (!block || !block.data) return;

      var layout = block.data.layout || {};
      var startX = e.clientX;
      var startY = e.clientY;
      var startLeft = layout.x || 0;
      var startTop = layout.y || 0;
      var startWidth = canvasBlock.offsetWidth;
      var startHeight = canvasBlock.offsetHeight;
      var useSnap = !e.shiftKey;
      var MIN_W = 80;
      var MIN_H = 60;

      canvasBlock.classList.add('wiki-canvas-resizing');
      document.body.style.cursor = direction + '-resize';
      document.body.style.userSelect = 'none';

      function onMove(ev) {
        var dx = ev.clientX - startX;
        var dy = ev.clientY - startY;
        var newLeft = startLeft;
        var newTop = startTop;
        var newWidth = startWidth;
        var newHeight = startHeight;

        if (direction.indexOf('e') !== -1) { newWidth = Math.max(MIN_W, startWidth + dx); }
        if (direction.indexOf('w') !== -1) { newWidth = Math.max(MIN_W, startWidth - dx); newLeft = startLeft + startWidth - newWidth; }
        if (direction.indexOf('s') !== -1) { newHeight = Math.max(MIN_H, startHeight + dy); }
        if (direction.indexOf('n') !== -1) { newHeight = Math.max(MIN_H, startHeight - dy); newTop = startTop + startHeight - newHeight; }

        if (useSnap) {
          newLeft = snapToGrid(newLeft);
          newTop = snapToGrid(newTop);
          newWidth = Math.max(MIN_W, snapToGrid(newWidth));
          newHeight = Math.max(MIN_H, snapToGrid(newHeight));
        }
        newLeft = Math.max(0, newLeft);
        newTop = Math.max(0, newTop);

        canvasBlock.style.left = newLeft + 'px';
        canvasBlock.style.top = newTop + 'px';
        canvasBlock.style.width = newWidth + 'px';
        canvasBlock.style.height = newHeight + 'px';
      }

      function onUp() {
        canvasBlock.classList.remove('wiki-canvas-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);

        var finalX = parseInt(canvasBlock.style.left) || 0;
        var finalY = parseInt(canvasBlock.style.top) || 0;
        var finalW = parseInt(canvasBlock.style.width) || startWidth;
        var finalH = parseInt(canvasBlock.style.height) || startHeight;

        if (!block.data.layout) block.data.layout = {};
        block.data.layout.x = finalX;
        block.data.layout.y = finalY;
        block.data.layout.w = finalW;
        block.data.layout.h = finalH;

        setActiveWikiBlocks(blocks);
        pushHistory(blocks);
      }

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  });
}

var _selectionDelegationAttached = false;
function attachClickSelectionHandlers(container) {
  if (!container || _selectionDelegationAttached) return;
  _selectionDelegationAttached = true;

  container.addEventListener('click', function(e) {
    if (!getWikiEditMode()) return;
    if (e.target.closest('.wiki-block-toolbar') || e.target.closest('.wiki-canvas-resize') || e.target.closest('button') || e.target.closest('input') || e.target.closest('textarea') || e.target.closest('select') || e.target.closest('a') || e.target.closest('.wiki-inline-editor-content')) {
      return;
    }
    var targetEl = e.target.closest('.wiki-canvas-block, .wiki-flow-block-wrap');
    if (!targetEl) return;
    var idx = parseInt(targetEl.dataset.blockIndex);
    if (isNaN(idx)) return;

    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      toggleBlockSelection(idx, e);
    } else {
      selectedBlockIndices.clear();
      selectedBlockIndices.add(idx);
      lastClickedIndex = idx;
      updateSelectionVisuals();

      var blocks = getActiveWikiBlocks();
      var block = blocks[idx];
      if (block && typeof isInlineType === 'function' && isInlineType(block.type) && window.wikiEditBlockInline) {
        window.wikiEditBlockInline(idx);
      }
    }
  });

  container.addEventListener('dblclick', function(e) {
    if (!getWikiEditMode()) return;
    if (e.target.closest('.wiki-block-toolbar') || e.target.closest('.wiki-canvas-resize') || e.target.closest('button')) return;
    var targetEl = e.target.closest('.wiki-canvas-block, .wiki-flow-block-wrap');
    if (!targetEl) return;
    var idx = parseInt(targetEl.dataset.blockIndex);
    if (isNaN(idx)) return;
    if (window.wikiEditBlock) {
      window.wikiEditBlock(idx);
    }
  });
}

function wikiRenderEditSidebar(blocks) {
  var cats = registry.categorized();
  var catNames = Object.keys(cats);
  var dropdownItems = '';
  catNames.forEach(function(cat) {
    if (cat === 'System') return;
    dropdownItems += '<div class="wiki-dropdown-category">' + wikiEscape(cat) + '</div>';
    cats[cat].forEach(function(b) {
      dropdownItems += '<button class="wiki-dropdown-item" data-click="wiki.editor.add-block" data-block-type="' + wikiEscape(b.type) + '">' + wikiEscape(b.label) + '</button>';
    });
  });

  return '<div class="wiki-edit-sidebar" id="wiki-edit-sidebar">' +
    '<div class="wiki-edit-sidebar-divider"></div>' +
    '<div class="wiki-edit-sidebar-section">' +
      '<div class="wiki-toc-page-info-title" style="color:var(--accent,var(--color-indigo-400));">Edit Mode</div>' +
      '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" data-click="wiki.editor.exit">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>Back' +
      '</button>' +
      '<div class="wiki-add-block-wrap">' +
        '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" id="wiki-add-block-btn">' +
          '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>Add Block' +
        '</button>' +
        '<div class="wiki-dropdown" id="wiki-add-block-dropdown">' + dropdownItems + '</div>' +
      '</div>' +
      '<div style="display:flex;gap:4px;margin-bottom:6px;">' +
        '<button class="btn btn-secondary btn-sm" data-click="wiki.editor.undo" aria-label="Undo" title="Undo (Ctrl+Z)" style="flex:1;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h10a5 5 0 015 5v2M3 10l4-4M3 10l4 4"/></svg> Undo</button>' +
        '<button class="btn btn-secondary btn-sm" data-click="wiki.editor.redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" style="flex:1;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 10H11a5 5 0 00-5 5v2m10-7l-4-4m4 4l-4 4"/></svg> Redo</button>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--ds-text-muted);margin-bottom:6px;" id="wiki-edit-block-count">' + (blocks ? blocks.length : 0) + ' block' + (blocks && blocks.length !== 1 ? 's' : '') + '</div>' +
      '<button class="btn btn-primary btn-sm wiki-edit-sidebar-btn" id="wiki-save-btn" data-click="wiki.editor.save" title="' + ((function(){ var r = getWikiUserRole(); return (r === 'trusted_editor' || r === 'moderator' || r === 'admin') ? 'Publish changes (Ctrl+S)' : 'Submit for review (Ctrl+S)'; })()) + '">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>' + ((function(){ var r = getWikiUserRole(); return (r === 'trusted_editor' || r === 'moderator' || r === 'admin') ? 'Publish changes' : 'Submit for review'; })()) +
      '</button>' +
      '<button id="btn-edit-json" class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" data-click="wiki.editor.toggle-json">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Edit JSON' +
      '</button>' +
      '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" data-click="wiki.editor.browse-media">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M14 8h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>Browse Media Library' +
      '</button>' +
      '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" data-click="wiki.editor.json-help">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>JSON Structure Help' +
      '</button>' +
      '<div class="wiki-edit-sidebar-danger-zone" style="margin-top:16px;padding-top:10px;border-top:1px solid var(--ds-danger);">' +
        '<div class="wiki-danger-zone-title" style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--ds-danger);margin-bottom:6px;">Danger zone</div>' +
        '<button class="btn btn-danger btn-sm wiki-edit-sidebar-btn wiki-clear-draft-btn" data-click="wiki.editor.clear-draft" aria-label="Clear Draft" title="Discard this local draft" style="width:auto;">' +
          '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>Clear Draft' +
        '</button>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function initSlashCommandListener() {
  document.addEventListener('keydown', function(e) {
    if (!getWikiEditMode()) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
      var active = document.activeElement;



      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      if (active && active.isContentEditable) return;
      e.preventDefault();
      var container = $('wiki-content');
      if (container) {
        showSlashMenu(container, function(type) {
          wikiAddBlock(type);
        });
      }
    }
  });
}

function initMediaHandlers() {
  var contentArea = $('wiki-content');
  if (contentArea) {
    wikiInitDragDropUpload(contentArea);
    contentArea.addEventListener('paste', function(e) {
      if (!getWikiEditMode()) return;
      var items = e.clipboardData && e.clipboardData.items;
      if (items) {
        for (var i = 0; i < items.length; i++) {
          if (items[i].type.startsWith('image/')) {
            e.preventDefault();
            var file = items[i].getAsFile();
            if (file) wikiPasteImageHandler(e);
            return;
          }
        }
      }
    });
  }
  document.addEventListener('wiki-media-uploaded', function(e) {
    var detail = e.detail;
    if (detail && detail.url) {
      wikiAddBlock('image', null, { src: detail.url, alt: detail.filename || '' });
    }
  });
}

function initCopyPasteListeners() {
  document.addEventListener('keydown', function(e) {
    if (!getWikiEditMode()) return;
    var isCtrl = e.ctrlKey || e.metaKey;
    if (!isCtrl) return;

    if (e.key === 'c' || e.key === 'C') {
      var active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      if (selectedBlockIndices.size > 0) {
        e.preventDefault();
        wikiCopyBlocks();
      }
    } else if (e.key === 'v' || e.key === 'V') {
      var active2 = document.activeElement;
      if (active2 && (active2.tagName === 'INPUT' || active2.tagName === 'TEXTAREA')) return;
      if (clipboard.length > 0) {
        e.preventDefault();
        wikiPasteBlocks();
      }
    } else if (e.key === 'd' || e.key === 'D') {
      var active3 = document.activeElement;
      if (active3 && (active3.tagName === 'INPUT' || active3.tagName === 'TEXTAREA')) return;
      if (selectedBlockIndices.size > 0) {
        e.preventDefault();
        wikiDuplicateSelected();
      }
    }
  });
}

function initFormattingToolbar() {
  // Document-level handlers so the toolbar keeps working after renderWiki
  // rebuilds #wiki-content, and shows for the whole inline edit session
  // (not only while text is selected).
  function maybeShowFor(el) {
    if (!el || !el.classList || !el.classList.contains('wiki-inline-editor-content')) return false;
    if (!getWikiEditMode()) return false;
    var blockEl = el.closest('.wiki-block');
    if (!blockEl) return false;
    var block = getActiveWikiBlocks()[parseInt(blockEl.dataset.blockIndex, 10)];
    if (!block || !isInlineType(block.type)) return false;
    if (!document.querySelector('.wiki-formatting-toolbar-wrap')) showFormattingToolbar(el);
    return true;
  }
  function inlineEditorStillOpen() {
    if (!getWikiEditMode()) return false;
    return !!document.querySelector('.wiki-inline-editor-content');
  }
  document.addEventListener('focusin', function(e) { maybeShowFor(e.target); }, true);
  document.addEventListener('focusout', function(e) {
    if (!e.target.classList || !e.target.classList.contains('wiki-inline-editor-content')) return;
    setTimeout(function() {
      if (inlineEditorStillOpen()) {
        var active = document.activeElement;
        if (active && active.classList && active.classList.contains('wiki-inline-editor-content')) {
          maybeShowFor(active);
        }
        return;
      }
      hideFormattingToolbar();
    }, 0);
  }, true);
  document.addEventListener('click', function(e) {
    if (e.target.closest && e.target.closest('.wiki-formatting-toolbar-wrap')) return;
    maybeShowFor(e.target);
  });
  document.addEventListener('selectionchange', function() {
    if (!getWikiEditMode()) return;
    var active = document.activeElement;
    if (!active || !active.classList || !active.classList.contains('wiki-inline-editor-content')) {
      if (inlineEditorStillOpen()) return;
      hideFormattingToolbar();
      return;
    }
    maybeShowFor(active);
  });
}

window.wikiCopyBlocks = function() {
  var blocks = getActiveWikiBlocks();
  clipboard = [];
  var sorted = Array.from(selectedBlockIndices).sort(function(a, b) { return a - b; });
  sorted.forEach(function(idx) {
    if (blocks[idx]) {
      clipboard.push(JSON.parse(JSON.stringify(blocks[idx])));
    }
  });
  if (clipboard.length > 0) {
    toast('Copied ' + clipboard.length + ' block(s)', 'success');
  }
};

window.wikiPasteBlocks = function() {
  if (!clipboard.length) return;
  var blocks = getActiveWikiBlocks();
  var insertAt = selectedBlockIndices.size > 0
    ? Math.max.apply(null, Array.from(selectedBlockIndices)) + 1
    : blocks.length;

  var pasted = clipboard.map(function(b) { return JSON.parse(JSON.stringify(b)); });
  for (var i = 0; i < pasted.length; i++) {
    blocks.splice(insertAt + i, 0, pasted[i]);
  }

  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  toast('Pasted ' + pasted.length + ' block(s)', 'success');
};

window.wikiDuplicateBlock = function(index, path) {
  var blocks = getActiveWikiBlocks();
  var arr = (path && path.length) ? resolveNestedContainer(blocks, path) : blocks;
  if (!arr || !arr[index]) return;
  var dup = JSON.parse(JSON.stringify(arr[index]));
  arr.splice(index + 1, 0, dup);
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiCopyBlockAt = function(index, path) {
  var blocks = getActiveWikiBlocks();
  var block = resolveNestedBlock(blocks, path, index);
  if (!block) return;
  clipboard = [JSON.parse(JSON.stringify(block))];
  toast('Copied 1 block(s)', 'success');
};

window.wikiOpenBlockMenu = function(el) {
  if (!el) return;
  var index = parseInt(el.dataset.blockIndex, 10);
  if (isNaN(index)) return;
  var path = parseBlockPath(el);
  var blocks = getActiveWikiBlocks();
  var arr = (path && path.length) ? resolveNestedContainer(blocks, path) : blocks;
  if (!arr) return;
  moreMenu(el, [
    { label: 'Copy', onSelect: function() { window.wikiCopyBlockAt(index, path); } },
    { label: 'Duplicate', onSelect: function() { window.wikiDuplicateBlock(index, path); } },
    { label: 'Move up', disabled: index <= 0, onSelect: function() { window.wikiMoveBlockUp(index, path); } },
    { label: 'Move down', disabled: index >= arr.length - 1, onSelect: function() { window.wikiMoveBlockDown(index, path); } },
    { label: 'Delete', danger: true, onSelect: function() { window.wikiDeleteBlock(index, path); } }
  ]);
};

function wikiDuplicateSelected() {
  var blocks = getActiveWikiBlocks();
  var sorted = Array.from(selectedBlockIndices).sort(function(a, b) { return a - b; });
  var dups = sorted.map(function(idx) {
    return blocks[idx] ? JSON.parse(JSON.stringify(blocks[idx])) : null;
  }).filter(Boolean);

  var insertAt = Math.max.apply(null, sorted) + 1;
  for (var i = 0; i < dups.length; i++) {
    blocks.splice(insertAt + i, 0, dups[i]);
  }

  selectedBlockIndices.clear();
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  toast('Duplicated ' + dups.length + ' block(s)', 'success');
}

window.wikiEditBlock = function(index, path) {
  const blocks = getActiveWikiBlocks();
  const block = resolveNestedBlock(blocks, path, index);
  if (!block) return;

  const type = block.type;
  const d = block.data || {};

  var fieldMap = registry.editFields(type, d);

  if (document.getElementById('wiki-block-edit-overlay')) wikiCloseOverlay('wiki-block-edit-overlay');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-block-edit-overlay';
  var appearanceHTML = '<div class="wiki-appearance-settings">' +
    '<label>Background Color<select id="wiki-ed-appearance-bg" class="wiki-input">' +
      '<option value="">Default</option>' +
      '<option value="wiki-bg-red" ' + (d.appearance && d.appearance.bg === 'wiki-bg-red' ? 'selected' : '') + '>Red</option>' +
      '<option value="wiki-bg-blue" ' + (d.appearance && d.appearance.bg === 'wiki-bg-blue' ? 'selected' : '') + '>Blue</option>' +
      '<option value="wiki-bg-green" ' + (d.appearance && d.appearance.bg === 'wiki-bg-green' ? 'selected' : '') + '>Green</option>' +
      '<option value="wiki-bg-gold" ' + (d.appearance && d.appearance.bg === 'wiki-bg-gold' ? 'selected' : '') + '>Gold</option>' +
      '<option value="wiki-bg-purple" ' + (d.appearance && d.appearance.bg === 'wiki-bg-purple' ? 'selected' : '') + '>Purple</option>' +
      '<option value="wiki-bg-dark" ' + (d.appearance && d.appearance.bg === 'wiki-bg-dark' ? 'selected' : '') + '>Dark</option>' +
    '</select></label>' +
    '<label>Border Style<select id="wiki-ed-appearance-border" class="wiki-input">' +
      '<option value="">Default</option>' +
      '<option value="wiki-border-solid" ' + (d.appearance && d.appearance.border === 'wiki-border-solid' ? 'selected' : '') + '>Solid</option>' +
      '<option value="wiki-border-dashed" ' + (d.appearance && d.appearance.border === 'wiki-border-dashed' ? 'selected' : '') + '>Dashed</option>' +
    '</select></label>' +
    '</div>';

  var tabHTML = '<div class="wiki-edit-tabs" style="display:flex;gap:10px;margin-bottom:15px;border-bottom:1px solid var(--ds-border);padding-bottom:10px;">' +
      '<button type="button" class="btn btn-sm btn-secondary" data-click="wiki.editor.tab-content">Content</button>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-click="wiki.editor.tab-appearance">Appearance</button>' +
    '</div>' +
    '<div id="wiki-edit-tab-content" style="display:block;">' + fieldMap + '</div>' +
    '<div id="wiki-edit-tab-appearance" style="display:none;">' + appearanceHTML + '</div>';

  overlay.innerHTML = '<div class="wiki-edit-block-modal">' +
    '<div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Edit ' + type.replace(/_/g,' ') + '</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.editor.close-block-modal" aria-label="Close">\u2715</button></div>' +
    '<div class="wiki-edit-modal-body-split">' +
      '<div class="wiki-edit-modal-body wiki-ed-fields">' + tabHTML + '</div>' +
      '<div class="wiki-live-preview-pane" id="wiki-live-preview-pane"></div>' +
    '</div>' +
    '<div class="wiki-edit-modal-footer"><button type="button" class="btn btn-secondary" data-click="wiki.editor.close-block-modal">Cancel</button><button type="button" class="btn btn-primary" data-click="wiki.editor.save-block" data-block-index="' + index + '">Save</button></div>' +
    '</div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
  overlay._blockData = d;
  overlay._blockPath = (path && path.length) ? path : null;

  if (type === 'image') {
    overlay.addEventListener('paste', function(e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image/') === 0) {
          e.preventDefault();
          var file = items[i].getAsFile();
          if (file) window.wikiImageUploadToSrc(file);
          return;
        }
      }
    });
    overlay.addEventListener('drop', function(e) {
      e.preventDefault();
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      for (var i = 0; i < files.length; i++) {
        if (files[i].type.indexOf('image/') === 0) {
          window.wikiImageUploadToSrc(files[i]);
          return;
        }
      }
    });
  }


  window.updateLivePreview = function() {
    const g = function(id) { return document.getElementById(id)?.value ?? ''; };
    const gl = function(id) { return document.getElementById(id)?.value?.trim() ?? ''; };
    const gLines = function(id) { return gl(id).split('\n').filter(Boolean); };
    const gCSV = function(id) { return gl(id).split(',').map(function(s) { return s.trim(); }).filter(Boolean); };
    const gRows = function(id) { return gl(id).split('\n').filter(Boolean).map(function(line) { return line.split('|').map(function(s) { return s.trim(); }); }); };

    try {
      const helpers = { g, gl, gLines, gCSV, gRows };
      const tempSaved = registry.save(type, JSON.parse(JSON.stringify(d)), helpers);

      const appearance = {};
      const bg = gl('wiki-ed-appearance-bg');
      const border = gl('wiki-ed-appearance-border');
      if (bg) appearance.bg = bg;
      if (border) appearance.border = border;
      if (Object.keys(appearance).length > 0) tempSaved.appearance = appearance;

      const tempBlock = { type: type, data: tempSaved };
      const ctx = { path: [index], blockIndex: index, readOnly: true };

      var sizeClass = (tempBlock.data && tempBlock.data.size && tempBlock.data.size !== 'full' && !tempBlock.data.customWidth) ? ' wiki-block-size-' + tempBlock.data.size : '';
      var appClass = '';
      if (tempBlock.data && tempBlock.data.appearance) {
        if (tempBlock.data.appearance.bg) appClass += ' ' + tempBlock.data.appearance.bg;
        if (tempBlock.data.appearance.border) appClass += ' ' + tempBlock.data.appearance.border;
      }
      var layoutStyle = '';
      if (tempBlock.data && tempBlock.data.customWidth) {
        layoutStyle = ' style="max-width:' + wikiEscape(tempBlock.data.customWidth) + ';margin-left:auto;margin-right:auto;"';
      }

      var html = registry.render(type, tempSaved, ctx);
      var wrapped = '<div class="wiki-block wiki-block-' + type + sizeClass + appClass + '"' + layoutStyle + '>' + html + '</div>';

      document.getElementById('wiki-live-preview-pane').innerHTML = wrapped;
    } catch (err) {
      document.getElementById('wiki-live-preview-pane').innerHTML = '<div class="wiki-muted">Preview error: ' + esc(err.message) + '</div>';
    }
  };

  overlay.addEventListener('input', window.updateLivePreview);
  overlay.addEventListener('change', window.updateLivePreview);


  window.updateLivePreview();
};

window.wikiSaveBlockEdit = function(index) {
  const blocks = getActiveWikiBlocks();
  const overlay = document.getElementById('wiki-block-edit-overlay');
  const path = overlay && overlay._blockPath;
  const block = resolveNestedBlock(blocks, path, index);
  if (!block) return;

  const g = function(id) { return document.getElementById(id)?.value ?? ''; };
  const gl = function(id) { return document.getElementById(id)?.value?.trim() ?? ''; };
  const gLines = function(id) { return gl(id).split('\n').filter(Boolean); };
  const gCSV = function(id) { return gl(id).split(',').map(function(s) { return s.trim(); }).filter(Boolean); };
  const gRows = function(id) { return gl(id).split('\n').filter(Boolean).map(function(line) { return line.split('|').map(function(s) { return s.trim(); }); }); };

  const helpers = { g, gl, gLines, gCSV, gRows };
  const saved = registry.save(block.type, block.data, helpers);


  const appearance = {};
  const bg = gl('wiki-ed-appearance-bg');
  const border = gl('wiki-ed-appearance-border');
  if (bg) appearance.bg = bg;
  if (border) appearance.border = border;

  if (Object.keys(appearance).length > 0) {
    saved.appearance = appearance;
  } else {
    delete block.data.appearance;
  }

  Object.assign(block.data, saved);

  wikiCloseOverlay('wiki-block-edit-overlay');
  pushHistory(getActiveWikiBlocks());
  wikiRenderEditBlocks();
  toast('Block updated', 'success');
};

window.wikiDeleteBlock = async function(index, path) {
  var confirmed = await confirmAction({
    title: 'Remove block?',
    body: 'Remove this block from the page? You can still cancel by editing before publishing.',
    confirmLabel: 'Remove block',
    danger: true
  });
  if (!confirmed) return;
  if (!isWikiRouteActive()) return;
  var blocks = getActiveWikiBlocks();
  if (path && path.length) {
    var container = resolveNestedContainer(blocks, path);
    if (!container) return;
    container.splice(index, 1);
  } else {
    blocks.splice(index, 1);
  }
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiDeleteSelected = async function() {
  if (!selectedBlockIndices.size) return;
  var confirmed = await confirmAction({
    title: 'Remove selected blocks?',
    body: 'Remove ' + selectedBlockIndices.size + ' selected block(s)?',
    confirmLabel: 'Remove blocks',
    danger: true
  });
  if (!confirmed) return;
  if (!isWikiRouteActive()) return;
  var blocks = getActiveWikiBlocks();
  var sorted = Array.from(selectedBlockIndices).sort(function(a, b) { return b - a; });
  sorted.forEach(function(idx) {
    blocks.splice(idx, 1);
  });
  selectedBlockIndices.clear();
  lastClickedIndex = -1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

function toggleInsertMode(active) {
  insertModeActive = active;
  if (!active) {
    pendingInsertIndex = null;
    pendingInsertPath = null;
    document.querySelectorAll('.wiki-insert-point.selected').forEach(function(el) {
      el.classList.remove('selected');
    });
  }
  var contentArea = $('wiki-content');
  if (!contentArea) return;
  var body = contentArea.querySelector('.wiki-body') || document.getElementById('wiki-body-read');
  if (!body) return;

  if (active) {
    body.classList.add('wiki-insert-mode');
    startInsertObserver();
  } else {
    body.classList.remove('wiki-insert-mode');
    stopInsertObserver();
  }
}

function startInsertObserver() {
  stopInsertObserver();
  if (!window.IntersectionObserver) return;
  insertObserver = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      entry.target.classList.toggle('offscreen', !entry.isIntersecting);
    });
  }, { rootMargin: '-10px 0px -10px 0px' });
  document.querySelectorAll('.wiki-insert-point').forEach(function(el) {
    insertObserver.observe(el);
  });
}

function stopInsertObserver() {
  if (insertObserver) {
    insertObserver.disconnect();
    insertObserver = null;
  }
  document.querySelectorAll('.wiki-insert-point.offscreen').forEach(function(el) {
    el.classList.remove('offscreen');
  });
}

window.wikiInsertAtPoint = function(index) {
  document.querySelectorAll('.wiki-insert-point.selected').forEach(function(el) {
    el.classList.remove('selected');
  });
  var point = document.querySelector('.wiki-insert-point[data-insert-index="' + index + '"]:not([data-nested])');
  if (point) point.classList.add('selected');
  pendingInsertIndex = index;
  pendingInsertPath = null;
  if (window.innerWidth <= 1024) {
    var blocks = getActiveWikiBlocks();
    var existingIdx = blocks.findIndex(function(b) { return b.type === '_mobilePicker'; });
    if (existingIdx >= 0) {
      blocks.splice(existingIdx, 1);
      if (index > existingIdx) index--;
    }
    blocks.splice(index, 0, { type: '_mobilePicker', data: { layout: { mode: 'flow' } } });
    setActiveWikiBlocks(blocks);
    wikiRenderEditBlocks();
    setTimeout(function() {
      var el = document.querySelector('.wiki-flow-block-wrap[data-block-index="' + index + '"]');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
    return;
  }

  var btn = point ? point.querySelector('.wiki-insert-point-btn') : null;
  if (btn) {
    wikiShowInsertMenu(index, btn);
  } else {
    var dd = document.getElementById('wiki-add-block-dropdown');
    if (dd && !dd.classList.contains('wiki-dropdown-open')) {
      dd.classList.add('wiki-dropdown-open');
    }
  }
};

window.wikiCloseMobilePicker = function() {
  var blocks = getActiveWikiBlocks();
  var existingIdx = blocks.findIndex(function(b) { return b.type === '_mobilePicker'; });
  if (existingIdx >= 0) {
    blocks.splice(existingIdx, 1);
    setActiveWikiBlocks(blocks);
    wikiRenderEditBlocks();
  }
  if (window.wikiInsertIndex === pendingInsertIndex) {
    window.wikiInsertIndex = null;
  }
  pendingInsertPath = null;
};

window.wikiReplaceMobilePicker = function(e, index, type) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  var blocks = getActiveWikiBlocks();
  if (blocks[index] && blocks[index].type === '_mobilePicker') {
    var newBlock = registry.createBlock(type);
    newBlock.data.layout = { mode: 'flow' };
    blocks[index] = newBlock;
    setActiveWikiBlocks(blocks);
    pushHistory(blocks);
    wikiRenderEditBlocks();

    setTimeout(function() {
      var newBlockEl = document.querySelector('.wiki-flow-block-wrap[data-block-index="' + index + '"]');
      if (newBlockEl) {
        newBlockEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        newBlockEl.classList.add('wiki-canvas-flash');
        selectedBlockIndices.clear();
        selectedBlockIndices.add(index);
        lastClickedIndex = index;
        updateSelectionVisuals();
      }
    }, 50);
  }
};

window.wikiCancelMobilePicker = function(e, index) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  var blocks = getActiveWikiBlocks();
  if (blocks[index] && blocks[index].type === '_mobilePicker') {
    blocks.splice(index, 1);
    setActiveWikiBlocks(blocks);
    wikiRenderEditBlocks();
  }
};

window.wikiOpenMobilePicker = function(index) {
  window.wikiInsertAtPoint(index);
};



window.wikiInsertAtPointNested = function(btn) {
  var point = btn && btn.closest ? btn.closest('.wiki-insert-point') : null;
  if (!point) return;
  var idx = point.getAttribute('data-insert-index');
  var pathAttr = point.getAttribute('data-insert-path');
  if (idx == null || !pathAttr) return;
  var path;
  try { path = JSON.parse(pathAttr); } catch (e) { return; }
  document.querySelectorAll('.wiki-insert-point.selected').forEach(function(el) {
    el.classList.remove('selected');
  });
  point.classList.add('selected');
  pendingInsertIndex = parseInt(idx, 10);
  wikiShowInsertMenu(pendingInsertIndex, btn);
  pendingInsertPath = path;
};

function waitForBlockEl(selector, maxWait, onFound) {
  var waited = 0;
  var timer = setInterval(function() {
    var el = document.querySelector(selector);
    if (el) {
      clearInterval(timer);
      onFound(el);
      return;
    }
    waited += 40;
    if (waited >= maxWait) clearInterval(timer);
  }, 40);
}

window.wikiEditBlockFromButton = function(btn, index) {
  wikiEditBlock(index, parseBlockPath(btn));
};

window.wikiDeleteBlockFromButton = function(btn, index) {
  wikiDeleteBlock(index, parseBlockPath(btn));
};

window.wikiAddBlock = function(type, insertIndex, presetData) {
  var blocks = getActiveWikiBlocks();
  var insertAt;
  var containerPath = pendingInsertPath;
  if (pendingInsertIndex != null) {
    insertAt = pendingInsertIndex;
  } else if (insertIndex != null) {
    insertAt = insertIndex;
  } else if (selectedBlockIndices.size > 0) {
    insertAt = Math.max.apply(null, Array.from(selectedBlockIndices)) + 1;
  } else {
    insertAt = blocks.length;
  }
  pendingInsertIndex = null;
  pendingInsertPath = null;
  document.querySelectorAll('.wiki-insert-point.selected').forEach(function(el) {
    el.classList.remove('selected');
  });

  var newBlock = registry.createBlock(type);
  newBlock.data.layout = { mode: 'flow' };
  if (presetData && typeof presetData === 'object') {
    Object.assign(newBlock.data, presetData);
  }

  var nested = containerPath && containerPath.length > 0;
  if (nested) {
    var container = resolveNestedContainer(blocks, containerPath);
    if (!container) return;
    container.splice(insertAt, 0, newBlock);
  } else {
    blocks.splice(insertAt, 0, newBlock);
  }
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  var dd = document.getElementById('wiki-add-block-dropdown');
  if (dd) dd.classList.remove('wiki-dropdown-open');
  var ddInline = document.getElementById('wiki-inline-add-dropdown');
  if (ddInline) ddInline.classList.remove('wiki-dropdown-open');
  removeInsertMenus();
  toggleInsertMode(false);
  if (nested) {




    wikiEditBlock(insertAt, containerPath);
  } else {
    if (!isInlineType(type)) {


      wikiEditBlock(insertAt);
    } else {
      waitForBlockEl('.wiki-flow-block-wrap[data-block-index="' + insertAt + '"]', 3000, function(newBlockEl) {
        if (getActiveInlineIndex() >= 0 && getActiveInlineIndex() !== insertAt) return;
        newBlockEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        newBlockEl.classList.add('wiki-canvas-flash');
        setTimeout(function() { newBlockEl.classList.remove('wiki-canvas-flash'); }, 1200);
        wikiEditBlockInline(insertAt);
      });
    }
  }
  toast('Added ' + type.replace(/_/g, ' '), 'success');
};

window.wikiInsertIndex = null;
window.wikiShowInsertMenu = function(index, btn) {
  removeInsertMenus();
  window.wikiInsertIndex = index;
  var cats = registry.categorized();
  var catNames = Object.keys(cats);
  var items = '';
  catNames.forEach(function(cat) {
    items += '<div class="wiki-dropdown-category">' + wikiEscape(cat) + '</div>';
    cats[cat].forEach(function(b) {
      items += '<button class="wiki-dropdown-item" data-click="wiki.editor.add-block-at-index" data-block-type="' + wikiEscape(b.type) + '">' + wikiEscape(b.label) + '</button>';
    });
  });
  var menu = document.createElement('div');
  menu.className = 'wiki-dropdown wiki-dropdown-open wiki-insert-menu';
  menu.id = 'wiki-insert-menu';
  menu.innerHTML = items;
  window.wikiPositionDropdown(menu, btn);
};

window.wikiInsertSide = function(index, side, btn) {
  removeInsertMenus();
  window.wikiInsertIndex = index;
  window.wikiInsertSideDir = side;
  var cats = registry.categorized();
  var catNames = Object.keys(cats);
  var items = '';
  catNames.forEach(function(cat) {
    items += '<div class="wiki-dropdown-category">' + wikiEscape(cat) + '</div>';
    cats[cat].forEach(function(b) {
      items += '<button class="wiki-dropdown-item" data-click="wiki.editor.insert-side" data-block-type="' + wikiEscape(b.type) + '" data-block-index="' + index + '" data-side="' + wikiEscape(side) + '">' + wikiEscape(b.label) + '</button>';
    });
  });
  var menu = document.createElement('div');
  menu.className = 'wiki-dropdown wiki-dropdown-open wiki-insert-menu';
  menu.id = 'wiki-insert-menu';
  menu.innerHTML = items;
  window.wikiPositionDropdown(menu, btn);
};

window.wikiDoInsertSide = function(type, index, side) {
  var blocks = getActiveWikiBlocks();
  var existingBlock = blocks[index];
  if (!existingBlock) return;

  if (!existingBlock.data) existingBlock.data = {};
  var existingLayout = existingBlock.data.layout || { mode: 'flow' };
  var existingCustomWidth = existingBlock.data.customWidth;

  var newCustomWidth;
  if (existingCustomWidth === '50%') {
    newCustomWidth = '25%';
  } else if (existingCustomWidth === '75%') {
    newCustomWidth = '37.5%';
  } else {
    newCustomWidth = '50%';
  }

  existingBlock.data.customWidth = newCustomWidth;
  if (!existingBlock.data.layout) existingBlock.data.layout = { mode: 'flow' };

  var newBlock = registry.createBlock(type);
  newBlock.data.customWidth = newCustomWidth;
  newBlock.data.layout = { mode: 'flow' };
  blocks.splice(side === 'left' ? index : index + 1, 0, newBlock);

  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  removeInsertMenus();
  toast('Added ' + type.replace(/_/g, ' '), 'success');
};

function removeInsertMenus() {
  var m = document.getElementById('wiki-insert-menu');
  if (m) m.remove();
  window.wikiInsertIndex = null;
  pendingInsertPath = null;
}

window.wikiSetBlockSize = function(index, size) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;

  if (!block.data) block.data = {};
  if (!block.data.layout) block.data.layout = { mode: 'flow' };

  if (size === 'full') {
    block.data.customWidth = null;
  } else if (size === '75') {
    block.data.customWidth = '75%';
  } else if (size === '50') {
    block.data.customWidth = '50%';
  } else if (size === '25') {
    block.data.customWidth = '25%';
  } else {
    block.data.customWidth = null;
  }

  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.cycleBlockWidth = function(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;
  if (!block.data) block.data = {};
  var cw = block.data.customWidth;
  var next;
  if (!cw) next = '75%';
  else if (cw === '75%') next = '50%';
  else if (cw === '50%') next = '25%';
  else next = null;
  block.data.customWidth = next;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  toast('Width: ' + (next || 'full'), 'success');
};

function rectsOverlap(a, b) {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

function findBarrierCollision(targetEl, container) {
  var floatingBlocks = container.querySelectorAll('.wiki-floating-block');
  var targetRect = targetEl.getBoundingClientRect();
  for (var i = 0; i < floatingBlocks.length; i++) {
    var other = floatingBlocks[i];
    if (other === targetEl) continue;
    var otherRect = other.getBoundingClientRect();
    if (rectsOverlap(targetRect, otherRect)) {
      return other;
    }
  }
  return null;
}

window.wikiMoveBlockUp = function(index, path) {
  var blocks = getActiveWikiBlocks();
  var arr = (path && path.length) ? resolveNestedContainer(blocks, path) : blocks;
  if (!arr || index <= 0 || index >= arr.length) return;
  var temp = arr[index];
  arr[index] = arr[index - 1];
  arr[index - 1] = temp;
  if (arr[index].data && arr[index].data.layout) arr[index].data.layout.z = index;
  if (arr[index - 1].data && arr[index - 1].data.layout) arr[index - 1].data.layout.z = index - 1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiMoveBlockDown = function(index, path) {
  var blocks = getActiveWikiBlocks();
  var arr = (path && path.length) ? resolveNestedContainer(blocks, path) : blocks;
  if (!arr || index < 0 || index >= arr.length - 1) return;
  var temp = arr[index];
  arr[index] = arr[index + 1];
  arr[index + 1] = temp;
  if (arr[index].data && arr[index].data.layout) arr[index].data.layout.z = index;
  if (arr[index + 1].data && arr[index + 1].data.layout) arr[index + 1].data.layout.z = index + 1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiBringToFront = function(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;
  var maxZ = 0;
  blocks.forEach(function(b) {
    if (b.data && b.data.layout && b.data.layout.z > maxZ) maxZ = b.data.layout.z;
  });
  if (!block.data) block.data = {};
  if (!block.data.layout) block.data.layout = {};
  block.data.layout.z = maxZ + 1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiSendToBack = function(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;
  var minZ = 0;
  blocks.forEach(function(b) {
    if (b.data && b.data.layout && b.data.layout.z < minZ) minZ = b.data.layout.z;
  });
  if (!block.data) block.data = {};
  if (!block.data.layout) block.data.layout = {};
  block.data.layout.z = minZ - 1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiDetachBlock = function(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;
  if (!block.data) block.data = {};

  var contentArea = $('wiki-content');
  var containerWidth = contentArea ? contentArea.offsetWidth - 60 : 760;

  var blockEl = document.querySelector('.wiki-flow-block-wrap[data-block-index="' + index + '"]');
  var x = 20;
  var y = 0;
  if (blockEl) {
    var readBody = document.getElementById('wiki-body-read');
    var blockRect = blockEl.getBoundingClientRect();
    if (readBody) {
      var bodyRect = readBody.getBoundingClientRect();


      var scrollOffset = getAutoScrollContainer().scrollTop || 0;
      x = Math.max(0, blockRect.left - bodyRect.left);
      y = blockRect.top - bodyRect.top + scrollOffset;
    } else {
      x = Math.max(0, blockRect.left);
      y = blockRect.top + window.scrollY;
    }
  }

  block.data.layout = {
    mode: 'floating',
    x: x,
    y: y,
    w: Math.round(containerWidth * 0.5),
    h: null,
    z: 0
  };

  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  toast('Block detached to floating mode', 'success');
};

window.wikiAttachBlock = function(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) return;
  if (!block.data) block.data = {};

  block.data.layout = { mode: 'flow' };

  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  toast('Block attached to flow', 'success');
};

window.wikiTabSwitch = function(tabId, index) {
  var container = document.getElementById(tabId);
  if (!container) return;
  var btns = container.querySelectorAll('.wiki-tab-btn');
  var panels = container.querySelectorAll('.wiki-tab-panel');
  btns.forEach(function(btn, i) {
    btn.classList.toggle('active', i === index);
    btn.setAttribute('aria-selected', i === index ? 'true' : 'false');
  });
  panels.forEach(function(panel, i) {
    panel.classList.toggle('active', i === index);
  });
};

window.wikiAccordionToggle = function(header) {
  var expanded = header.getAttribute('aria-expanded') === 'true';
  var body = header.nextElementSibling;
  header.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  body.classList.toggle('open', !expanded);
};

window.wikiEnterEditMode = wikiEnterEditMode;
window.wikiExitEditMode = wikiExitEditMode;




window.wikiToggleJsonMode = async function() {
  if (!jsonMode) {
    var contentArea = document.getElementById('wiki-content');
    if (!contentArea) return;



    if (!window.ace) {
      var aceOk = await loadAce();
      if (jsonMode) return;
      if (!aceOk || !window.ace) toast('JSON editor failed to load', 'error');
    }


    if (!document.getElementById('json-editor-view')) {
      var jsonHtml = `
        <div id="json-editor-view" style="display:none; flex-direction:column; height:100%; width:100%;">
          <div style="display:flex; justify-content:space-between; padding:10px; background:var(--ds-surface-raised); border-bottom:1px solid var(--ds-border);">
            <div style="display:flex; gap:10px;">
              <button id="json-btn-format" class="btn btn-secondary btn-sm">Format</button>
              <button id="json-btn-validate" class="btn btn-secondary btn-sm">Validate</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              <button id="json-btn-download" class="btn btn-secondary btn-sm">Download .json</button>
              <label class="btn btn-secondary btn-sm" style="margin:0;cursor:pointer;">
                Upload .json <input type="file" id="json-upload" accept=".json" style="display:none;">
              </label>
              <span aria-hidden="true" style="width:1px;height:20px;background:var(--ds-border);display:inline-block;"></span>
              <button id="json-btn-reset" class="btn btn-danger btn-sm">Reset</button>
            </div>
          </div>
          <div id="json-media-section" style="display:none; padding:15px; background:var(--ds-danger-soft); border-bottom:1px solid var(--ds-danger);">
            <h4 style="margin-top:0; color:var(--ds-danger); margin-bottom:10px;">Missing Required Media Assets</h4>
            <div id="json-media-list" style="display:flex; flex-direction:column; gap:10px;"></div>
          </div>
          <div id="json-editor-container" style="flex:1; width:100%; min-height:500px;"></div>
        </div>
      `;
      contentArea.insertAdjacentHTML('beforeend', jsonHtml);

      document.getElementById('json-btn-format').addEventListener('click', function() {
        var data = window.getEditorJson();
        if (data) {
          jsonAceEditor.setValue(JSON.stringify(data, null, 2), -1);
          toast('Formatted successfully', 'success');
        } else {
          toast('Cannot format invalid JSON', 'error');
        }
      });
      document.getElementById('json-btn-validate').addEventListener('click', function() {
        window.validateJsonContent(true);
      });
      document.getElementById('json-btn-reset').addEventListener('click', async function() {
        var confirmed = await confirmAction({
          title: 'Reset JSON editor?',
          body: 'Discard all changes and reset to the original page content? This cannot be undone.',
          confirmLabel: 'Reset',
          danger: true
        });
        if (!confirmed) return;
        jsonAceEditor.setValue(JSON.stringify(jsonOriginalBlocks, null, 2), -1);
        localStorage.removeItem('wiki_json_draft_' + window.getActiveWikiPageSlug());
        toast('Reset to original', 'success');
      });
      document.getElementById('json-btn-download').addEventListener('click', function() {
        var val = jsonAceEditor.getValue();
        var blob = new Blob([val], {type: "application/json"});
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = window.getActiveWikiPageSlug() + "-blocks.json";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
      document.getElementById('json-upload').addEventListener('change', function(e) {
        var file = e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function(evt) {
          try {
            var d = JSON.parse(evt.target.result);
            if (!Array.isArray(d)) throw new Error('Must be a block array');
            jsonAceEditor.setValue(JSON.stringify(d, null, 2), -1);
            toast('File uploaded', 'success');
          } catch(err) {
            toast('Upload failed: ' + err.message, 'error');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });
    }

    jsonMode = true;


    var editableEls = contentArea.querySelectorAll('.wiki-editable');
    for (var i = 0; i < editableEls.length; i++) editableEls[i].style.display = 'none';


    var addBtn = document.getElementById('wiki-add-block-btn');
    if (addBtn) addBtn.style.display = 'none';

    document.getElementById('json-editor-view').style.display = 'flex';
    document.getElementById('btn-edit-json').innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Visual Mode';

    if (!jsonAceEditor && window.ace) {


      ace.config.set('basePath', '/vendor/ace/');
      jsonAceEditor = ace.edit("json-editor-container");
      jsonAceEditor.setTheme("ace/theme/tomorrow_night_eighties");
      jsonAceEditor.session.setMode("ace/mode/json");
      jsonAceEditor.setOptions({
        fontSize: "13px",
        showPrintMargin: false,
        showGutter: true,
        highlightActiveLine: true,
        wrap: true,
        tabSize: 2,
        useWorker: false
      });
      jsonAceEditor.on('change', function() {
        if(window.getActiveWikiPageSlug()) {
          localStorage.setItem('wiki_json_draft_' + window.getActiveWikiPageSlug(), jsonAceEditor.getValue());
        }
      });
    }

    if (jsonAceEditor) {
      var blocks = window.getActiveWikiBlocksGlobal();

      if ((!blocks || blocks.length === 0) && window._getActiveWikiPage) {
        var page = window._getActiveWikiPage();
        if (page && page.content_blocks) {
          blocks = Array.isArray(page.content_blocks) ? page.content_blocks : [];
        }
      }
      jsonOriginalBlocks = JSON.parse(JSON.stringify(blocks));
      var draft = localStorage.getItem('wiki_json_draft_' + window.getActiveWikiPageSlug());
      if (draft) {
        jsonAceEditor.setValue(draft, -1);
        toast('Restored unsaved draft', 'success');
      } else {
        jsonAceEditor.setValue(JSON.stringify(blocks, null, 2), -1);
      }
      setTimeout(() => jsonAceEditor.resize(), 100);
    }

  } else {
    jsonMode = false;
    var jsonView = document.getElementById('json-editor-view');
    if (jsonView) jsonView.style.display = 'none';

    const contentArea = document.getElementById('wiki-content');
    if (contentArea) {
      const editableEls = contentArea.querySelectorAll('.wiki-editable');
      for (let i = 0; i < editableEls.length; i++) editableEls[i].style.display = '';
    }

    const addBtn = document.getElementById('wiki-add-block-btn');
    if (addBtn) addBtn.style.display = '';

    var btnEditJson = document.getElementById('btn-edit-json');
    if (btnEditJson) {
      btnEditJson.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" class="wiki-btn-icon"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Edit JSON';
    }




    if (typeof wikiRenderEditBlocks === 'function') {
      wikiRenderEditBlocks();
    } else if (window.wikiRenderEditBlocks) {
      window.wikiRenderEditBlocks();
    }
  }
};

window.getActiveWikiBlocksGlobal = function() {

  if (window._getActiveWikiBlocks) return window._getActiveWikiBlocks();
  return [];
};

window.getActiveWikiPageSlug = function() {
  if (window._getActiveWikiPage) {
    var p = window._getActiveWikiPage();
    return p ? (p.slug || p.id) : 'unknown';
  }
  return 'unknown';
};

window.getEditorJson = function() {
  try {
    return JSON.parse(jsonAceEditor.getValue());
  } catch(e) {
    return null;
  }
};

window.validateJsonContent = function(showToast) {
  var data = window.getEditorJson();
  var callbacks = {
    onError: function(msg) { if (showToast) toast(msg, 'error'); },
    onSuccess: function(msg) { if (showToast) toast(msg, 'success'); }
  };

  var result = sharedValidate(data, callbacks);
  var mediaSec = document.getElementById('json-media-section');
  if (!result.valid) {
    var mediaList = document.getElementById('json-media-list');
    if (result.mediaMissing.length > 0) {
      mediaSec.style.display = 'block';
      var h = '';
      result.mediaMissing.forEach(function(m) {
        var title = m.parentId ? 'Gallery Image ' + (m.index + 1) + ' (Block ' + m.parentId + ')' : (m.type === 'video' ? 'Video' : 'Image') + ' Block ' + m.id;
        h += '<div class="media-upload-item" style="display:flex; justify-content:space-between; align-items:center; background:var(--ds-surface-raised); padding:10px; border-radius:4px;">';
        h += '<div class="media-upload-info"><div style="font-weight:600; color:var(--ds-text);">' + esc(title) + '</div><div style="font-size:12px; color:var(--ds-danger);">Missing media URL</div></div>';
        h += '<label class="btn btn-primary btn-sm" style="margin:0;cursor:pointer;">Upload<input type="file" id="json-media-upload-' + esc(m.id) + '" style="display:none;" accept="image/*,video/*" data-change="wiki.editor.media-upload" data-block-id="' + esc(m.id) + '" data-parent-id="' + esc(m.parentId || '') + '" data-media-index="' + (m.index !== undefined ? m.index : -1) + '"></label>';
        h += '</div>';
      });
      mediaList.innerHTML = h;
      if (showToast) toast('Missing media assets found', 'error');
    }
    return false;
  }

  mediaSec.style.display = 'none';
  if (showToast) toast('JSON is valid', 'success');
  return true;
};

window.handleJsonMediaUpload = async function(e, blockId, parentId, index) {
  var file = e.target.files[0];
  if (!file) return;
  var btn = e.target.parentElement;
  btn.textContent = 'Uploading...';

  var formData = new FormData();
  formData.append('file', file);

  try {
    var res = await fetch('/api/wiki/media/upload', { method: 'POST', body: formData });
    var result = await res.json().catch(() => ({ error: 'Invalid server response format' }));
    if (!result || result.error) throw new Error(result ? result.error : 'Upload failed');

    var editorData = window.getEditorJson();
    if (!editorData) throw new Error('JSON became invalid during upload');

    if (parentId) {
      var p = editorData.find(function(b) { return b.id === parentId; });
      if (p && p.data && p.data.images && p.data.images[index]) p.data.images[index].src = result.url;
    } else {
      var b = editorData.find(function(b) { return b.id === blockId; });
      if (b) {
        if (!b.data) b.data = {};
        b.data[getMediaField(b.type)] = result.url;
      }
    }

    jsonAceEditor.setValue(JSON.stringify(editorData, null, 2), -1);
    toast('Media uploaded and linked', 'success');
    window.validateJsonContent(false);
  } catch(err) {
    toast('Upload failed: ' + err.message, 'error');
    btn.textContent = 'Upload';
  }
};

window.esc = esc;

window.wikiJsonShowDiff = function() {
  if (!window.validateJsonContent(true)) return;
  var newBlocks = window.getEditorJson();
  if (!newBlocks) return;

  var diff = generateDiff(jsonOriginalBlocks, newBlocks);

  if (diff.unchanged) {
    toast('No changes detected', 'success');
    return;
  }

  var h = '';
  diff.items.forEach(function(item) {
    var badgeClass, badgeColor, bgColor;
    if (item.type === 'add') { badgeClass = 'ADD'; badgeColor = 'var(--ds-success)'; bgColor = 'var(--ds-success-soft)'; }
    else if (item.type === 'mod') { badgeClass = 'MOD'; badgeColor = 'var(--ds-warning)'; bgColor = 'var(--ds-warning-soft)'; }
    else { badgeClass = 'DEL'; badgeColor = 'var(--ds-danger)'; bgColor = 'var(--ds-danger-soft)'; }
    h += '<div style="margin-bottom:8px; display:flex; align-items:center; gap:10px; background:' + bgColor + '; padding:8px; border-radius:4px;">';
    h += '<span style="background:' + bgColor + '; color:' + badgeColor + '; padding:2px 6px; border-radius:4px; font-weight:600; font-size:12px;">' + badgeClass + '</span>';
    h += '<span style="color:var(--ds-text); font-size:14px;"><strong>' + esc(item.blockType) + '</strong> ' + esc(item.label) + '</span>';
    h += '</div>';
  });

  if (document.getElementById('wiki-json-diff-overlay')) wikiCloseOverlay('wiki-json-diff-overlay');
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-json-diff-overlay';
  overlay.style.zIndex = '999999';

  var sumHtml = '<div style="display:flex;gap:15px;margin-bottom:15px;font-weight:600;font-size:14px;">';
  sumHtml += '<div style="color:var(--ds-success);">+ ' + diff.add + ' Added</div>';
  sumHtml += '<div style="color:var(--ds-warning);">~ ' + diff.mod + ' Modified</div>';
  sumHtml += '<div style="color:var(--ds-danger);">- ' + diff.del + ' Deleted</div>';
  sumHtml += '</div>';

  var jsonRoleForModal = getWikiUserRole();
  var jsonTrustedForModal = jsonRoleForModal === 'trusted_editor' || jsonRoleForModal === 'moderator' || jsonRoleForModal === 'admin';
  var jsonReasonHint = jsonTrustedForModal ? 'Describe your changes (optional)' : 'Describe your changes (required)';
  var jsonActionLabel = jsonTrustedForModal ? 'Publish changes' : 'Submit for review';
  var jsonReasonHtml = '<label>' + jsonReasonHint + '<textarea id="wiki-json-save-reason" class="wiki-input wiki-textarea" rows="3" placeholder="e.g. Added section on GvG builds"></textarea></label>';

  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:600px;">' +
    '<div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Review JSON Changes</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.editor.close-json-diff" aria-label="Close">&#x2715;</button></div>' +
    '<div class="wiki-edit-modal-body">' + sumHtml + h + jsonReasonHtml + '</div>' +
    '<div class="wiki-edit-modal-footer"><button type="button" class="btn btn-secondary" data-click="wiki.editor.close-json-diff">Cancel</button><button type="button" class="btn btn-primary" data-click="wiki.editor.json-submit">' + jsonActionLabel + '</button></div>' +
    '</div>';

  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiJsonSubmitEdit = function() {
  var newBlocks = window.getEditorJson();
  if (!newBlocks) return;

  var pageRef = window.getActiveWikiPageSlug();
  if (!pageRef || pageRef === 'unknown') return;

  var activePageForJson = window._getActiveWikiPage ? window._getActiveWikiPage() : null;
  var jsonRole = getWikiUserRole();
  var jsonTrusted = jsonRole === 'trusted_editor' || jsonRole === 'moderator' || jsonRole === 'admin';
  var jsonBaseVersion = activePageForJson ? activePageForJson.version : undefined;
  var reasonInput = document.getElementById('wiki-json-save-reason');
  var jsonReason = reasonInput ? reasonInput.value.trim() : '';
  if (!jsonTrusted && !jsonReason) {
    toast('Change reason is required.', 'error');
    return;
  }

  wikiCloseOverlay('wiki-json-diff-overlay');

  var payload = jsonTrusted
    ? {
        content_blocks: newBlocks,
        content: JSON.stringify(newBlocks),
        reason: jsonReason,
        expected_version: jsonBaseVersion
      }
    : {
        blocks: newBlocks,
        new_content_blocks: newBlocks,
        reason: jsonReason,
        base_version: jsonBaseVersion
      };

  toast('Submitting changes...', 'info');
  fetch('/api/wiki/pages/' + pageRef + (jsonTrusted ? '' : '/edit-request'), {
    method: jsonTrusted ? 'PUT' : 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(async r => {
    const res = await r.json().catch(() => ({ error: 'Invalid response from server' }));
    if (r.status === 409) {
      if (typeof window.wikiShowConflictBanner === 'function') {
        window.wikiShowConflictBanner(res.current_version, res.base_version !== undefined ? res.base_version : jsonBaseVersion);
      } else {
        toast(res.error || 'This page changed since you started editing. Your draft is safe.', 'error');
      }
      const err = new Error(res.error || 'Conflict');
      err.isConflict = true;
      throw err;
    }
    if (!r.ok || res.error) throw new Error(res.error || ('Error ' + r.status));
    return res;
  }).then(res => {
    toast(jsonTrusted ? 'Published. The live page is updated.' : 'Changes saved successfully', 'success');
    if (jsonTrusted && activePageForJson && res.version !== undefined && res.version !== null) {
      activePageForJson.version = res.version;
    }
    localStorage.removeItem('wiki_json_draft_' + pageRef);


    window.wikiToggleJsonMode();

    if (window._setActiveWikiBlocks) {
      window._setActiveWikiBlocks(newBlocks);
      if (typeof wikiRenderEditBlocks === 'function') {
        wikiRenderEditBlocks();
      } else if (window.wikiRenderEditBlocks) {
        window.wikiRenderEditBlocks();
      }
    }
  }).catch(err => {
    if (err && err.isConflict) return; // banner already shown, draft kept
    toast('Failed to save: ' + err.message, 'error');
  });
};
