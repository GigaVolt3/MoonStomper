import { registry } from './blocks/registry.js';
import { getActiveWikiPage, getActiveWikiBlocks, setActiveWikiBlocks, getWikiEditMode, setWikiEditMode } from './state.js';
import { wikiEscape } from './helpers.js';
import { $, toast } from './context.js';
import { createRenderContext, wikiRenderBlockWithContext, wikiRenderFlowEditBlocks } from './render.js';
import { pushHistory, undo, redo, clearHistory } from './editor/core.js';
import { showSlashMenu, hideSlashMenu } from './editor/slash-commands.js';
import { scheduleAutoSave, loadDraft, clearDraft, hasDraft } from './editor/auto-save.js';
import { initKeyboardShortcuts } from './editor/keyboard.js';
import { wikiInitDragDropUpload, wikiPasteImageHandler } from './media-library.js';
import { initInlineEditor, isInlineType, getActiveInlineIndex, wikiEditBlockInline, wikiSaveBlockInline, wikiCancelBlockInline } from './editor/inline-editor.js';
import { showFormattingToolbar, hideFormattingToolbar } from './editor/formatting-toolbar.js';

var editorInitialized = false;
var selectedBlockIndices = new Set();
var clipboard = [];
var lastClickedIndex = -1;
var activeDropIndicator = null;
var insertModeActive = false;
var insertObserver = null;
var pendingInsertIndex = null;

// JSON Mode state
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
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-draft-overlay';
  var mins = Math.round((Date.now() - draft.savedAt) / 60000);
  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:420px;"><div class="wiki-edit-modal-header"><h3>Draft Found</h3><button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'wiki-draft-overlay\').remove()">\u2715</button></div><div class="wiki-edit-modal-body" style="padding:16px;"><p style="margin-bottom:12px;color:var(--text-secondary);font-size:0.9rem;">You have an unsaved draft from ' + (mins < 1 ? 'less than a minute' : mins + ' minutes') + ' ago.</p><div style="display:flex;flex-direction:column;gap:8px;"><button class="btn btn-primary" onclick="wikiLoadDraftAndEdit()" style="width:100%;">Continue Editing Draft</button><button class="btn btn-secondary" onclick="wikiResetDraftAndEdit()" style="width:100%;">Reset Draft & Start Fresh</button><button class="btn btn-secondary" onclick="document.getElementById(\'wiki-draft-overlay\').remove()" style="width:100%;">Cancel</button></div></div></div>';
  document.body.appendChild(overlay);
};

window.wikiLoadDraftAndEdit = function() {
  var page = getActiveWikiPage();
  if (!page || !page.id) return;
  var draft = loadDraft(page.id);
  if (draft && draft.blocks) {
    setActiveWikiBlocks(draft.blocks);
  }
  document.getElementById('wiki-draft-overlay')?.remove();
  wikiEnterEditMode();
};

window.wikiResetDraftAndEdit = function() {
  var page = getActiveWikiPage();
  if (page && page.id) clearDraft(page.id);
  document.getElementById('wiki-draft-overlay')?.remove();
  wikiEnterEditMode();
};

window.wikiClearDraftBtn = function() {
  if (confirm('Are you sure you want to discard your draft? This cannot be undone.')) {
    var page = getActiveWikiPage();
    if (page && page.id) clearDraft(page.id);
    wikiExitEditMode();
  }
};

export function wikiEnterEditMode() {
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

  var readonlyEls = contentArea.querySelectorAll('.wiki-readonly');
  for (var i = 0; i < readonlyEls.length; i++) {
    if (!readonlyEls[i].classList.contains('wiki-body')) {
      readonlyEls[i].style.display = 'none';
    }
  }
  var els = contentArea.querySelectorAll('.wiki-editable');
  for (i = 0; i < els.length; i++) els[i].style.display = '';

  var existingSidebar = document.getElementById('wiki-edit-sidebar');
  if (existingSidebar) existingSidebar.remove();
  var sidebarHtml = wikiRenderEditSidebar(getActiveWikiBlocks());
  var toc = document.getElementById('wiki-toc');
  var isTocVisible = toc && window.getComputedStyle(toc).display !== 'none';
  var sidebarParent;
  if (!isTocVisible) {
    sidebarParent = contentArea;
    sidebarParent.insertAdjacentHTML('afterbegin', sidebarHtml);
  } else {
    sidebarParent = toc;
    sidebarParent.insertAdjacentHTML('beforeend', sidebarHtml);
  }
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
            'progress': { label: 'Overall Completion', value: 75, color: '#10b981' },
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
        
        // Position to the left of the dropdown item
        var leftPos = rect.left - 365; // 350px width + 15px gap
        if (leftPos < 10) leftPos = rect.right + 15; // If too close to left edge, show on right
        
        // Ensure it doesn't overflow bottom
        var paneHeight = previewPane.offsetHeight || 200; // rough estimate if not rendered yet
        var topPos = rect.top - 20;
        if (topPos + paneHeight > window.innerHeight) {
           topPos = window.innerHeight - paneHeight - 20;
        }
        
        previewPane.style.left = leftPos + 'px';
        previewPane.style.top = Math.max(10, topPos) + 'px';
        previewPane.classList.add('wiki-preview-visible');
      }, 150); // slight delay to prevent flashing
    }
  });

  document.addEventListener('mouseout', function(e) {
    if (e.target && e.target.classList && e.target.classList.contains('wiki-dropdown-item')) {
      clearTimeout(hoverTimer);
      // Wait a tiny bit before hiding to allow moving mouse to the preview if needed
      hoverTimer = setTimeout(function() {
        previewPane.classList.remove('wiki-preview-visible');
      }, 50);
    }
  });
}

export function wikiExitEditMode() {
  setWikiEditMode(false);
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
  requestAnimationFrame(function() {
    _editRenderPending = false;
    _doRenderEditBlocks();
  });
}

function _doRenderEditBlocks() {
  const blocks = getActiveWikiBlocks();

  var contentArea = $('wiki-content');
  if (!contentArea) return;

  var readBody = document.getElementById('wiki-body-read');
  if (readBody) {
    readBody.innerHTML = wikiRenderFlowEditBlocks(blocks);
    readBody.classList.remove('wiki-readonly');
    readBody.classList.add('wiki-editable');
    if (insertModeActive) readBody.classList.add('wiki-insert-mode');
  } else {
    var wikiBody = contentArea.querySelector('.wiki-body');
    if (wikiBody) {
      wikiBody.innerHTML = wikiRenderFlowEditBlocks(blocks);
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
function startAutoScroll(e) {
  stopAutoScroll();
  var y = e.clientY;
  var h = window.innerHeight;
  var zone = 60;
  var speed = 0;
  if (y < zone) speed = -Math.max(2, Math.round((zone - y) / 5));
  else if (y > h - zone) speed = Math.max(2, Math.round((y - (h - zone)) / 5));
  if (speed) {
    autoScrollInterval = setInterval(function() {
      window.scrollBy(0, speed);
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
      var blocks = getActiveWikiBlocks();
      var block = blocks[blockIndex];
      if (!block) return;

      var flowWrap = handle.closest('.wiki-flow-block-wrap');
      var floatingBlock = handle.closest('.wiki-floating-block');
      var targetEl = flowWrap || floatingBlock;
      if (!targetEl) return;

      var isFloating = block.data && block.data.layout && block.data.layout.mode === 'floating';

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

        ghost.style.left = (ev.clientX + 12) + 'px';
        ghost.style.top = (ev.clientY + 12) + 'px';
        ghost.style.display = 'block';

        clearDropIndicators();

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
        ghost.remove();
        targetEl.classList.remove('wiki-flow-dragging');
        clearDropIndicators();
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);

        if (dropTarget && dropPosition) {
          var targetIdx = parseInt(dropTarget.dataset.blockIndex);
          var movedBlock = blocks.splice(blockIndex, 1)[0];
          var insertIdx = targetIdx;
          if (blockIndex < targetIdx) insertIdx--;
          if (dropPosition === 'after') insertIdx++;
          blocks.splice(insertIdx, 0, movedBlock);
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

  var _floatRafPending = false;
  var _lastMoveEv = null;
  function onMove(ev) {
    _lastMoveEv = ev;
    if (_floatRafPending) return;
    _floatRafPending = true;
    requestAnimationFrame(function() {
      _floatRafPending = false;
      _processFloatMove(_lastMoveEv);
    });
  }

  function _processFloatMove(ev) {
    var dx = ev.clientX - startX;
    var dy = ev.clientY - startY;
    var newX = startLeft + dx;
    var newY = startTop + dy;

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
  var scrollableItems = '';
  catNames.forEach(function(cat) {
    dropdownItems += '<div class="wiki-dropdown-category">' + wikiEscape(cat) + '</div>';
    cats[cat].forEach(function(b) {
      dropdownItems += '<button class="wiki-dropdown-item" onclick="wikiAddBlock(\'' + b.type + '\')" data-block-type="' + b.type + '">' + wikiEscape(b.label) + '</button>';
      scrollableItems += '<button class="btn btn-secondary btn-sm" onclick="wikiAddBlock(\'' + b.type + '\')" style="flex-shrink:0; white-space:nowrap; padding: 4px 8px; margin:0;" title="' + wikiEscape(b.label) + '">' + wikiEscape(b.label) + '</button>';
    });
  });

  return '<div class="wiki-edit-sidebar" id="wiki-edit-sidebar">' +
    '<div class="wiki-edit-sidebar-divider"></div>' +
    '<div class="wiki-edit-sidebar-section">' +
      '<div class="wiki-toc-page-info-title" style="color:var(--accent,#818cf8);">Edit Mode</div>' +
      '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" onclick="wikiExitEditMode()" style="width:100%;margin-bottom:6px;">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>Back' +
      '</button>' +
      '<div class="wiki-add-block-wrap" style="width:100%;margin-bottom:6px;">' +
        '<button class="btn btn-primary btn-sm wiki-edit-sidebar-btn" id="wiki-add-block-btn" style="width:100%;">' +
          '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>Add Block' +
        '</button>' +
        '<div class="wiki-dropdown" id="wiki-add-block-dropdown">' + dropdownItems + '</div>' +
      '</div>' +
      '<div style="display:flex;gap:4px;margin-bottom:6px;">' +
        '<button class="btn btn-secondary btn-sm" onclick="wikiUndo()" title="Undo (Ctrl+Z)" style="flex:1;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h10a5 5 0 015 5v2M3 10l4-4M3 10l4 4"/></svg></button>' +
        '<button class="btn btn-secondary btn-sm" onclick="wikiRedo()" title="Redo (Ctrl+Y)" style="flex:1;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 10H11a5 5 0 00-5 5v2m10-7l-4-4m4 4l-4 4"/></svg></button>' +
      '</div>' +
      '<div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:6px;" id="wiki-edit-block-count">' + (blocks ? blocks.length : 0) + ' block' + (blocks && blocks.length !== 1 ? 's' : '') + '</div>' +
      '<button class="btn btn-primary btn-sm wiki-edit-sidebar-btn" onclick="wikiSaveBlocks()" style="width:100%;">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>Save & Submit' +
      '</button>' +
      '<button id="btn-edit-json" class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" onclick="window.wikiToggleJsonMode()" style="width:100%;margin-top:6px;">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Edit JSON' +
      '</button>' +
      '<button class="btn btn-secondary btn-sm wiki-edit-sidebar-btn" onclick="wikiShowJsonStructureHelp()" style="width:100%;margin-top:6px;">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>JSON Structure Help' +
      '</button>' +
      '<button class="btn btn-danger btn-sm wiki-edit-sidebar-btn" onclick="wikiClearDraftBtn()" style="width:100%;margin-top:6px;">' +
        '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>Clear Draft' +
      '</button>' +
    '</div>' +
    '<div class="wiki-edit-block-picker-scrollable" style="display:flex; overflow-x:auto; gap:6px; padding: 4px 0; width: 100%; border-top: 1px solid var(--border); -webkit-overflow-scrolling: touch; order: -1; margin-bottom: 4px; padding-bottom: 4px; scrollbar-width: none;">' +
      scrollableItems +
    '</div>' +
  '</div>';
}

function wikiRenderCanvasBlocksHTML(blocks) {
  if (!blocks || !blocks.length) {
    return '<div class="wiki-edit-empty" style="display:flex;align-items:center;justify-content:center;min-height:400px;"><p style="color:var(--text-muted);text-align:center;">This page is empty. Click "Add Block" to start.</p></div>';
  }

  var html = '';
  var maxBottom = 0;

  blocks.forEach(function(block, i) {
    var layout = (block.data && block.data.layout) || {};
    var x = layout.x != null ? layout.x : 20;
    var y = layout.y != null ? layout.y : 20;
    var w = layout.w != null ? layout.w : 760;
    var h = layout.h != null ? layout.h : null;
    var z = layout.z || 0;

    var posStyle = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;z-index:' + z + ';';
    if (h != null && h > 0) posStyle += 'height:' + h + 'px;';

    var blockHtml = wikiRenderBlockForEdit(block, i);
    var resizeHandles =
      '<div class="wiki-canvas-resize wiki-canvas-resize-n" data-direction="n"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-ne" data-direction="ne"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-e" data-direction="e"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-se" data-direction="se"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-s" data-direction="s"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-sw" data-direction="sw"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-w" data-direction="w"></div>' +
      '<div class="wiki-canvas-resize wiki-canvas-resize-nw" data-direction="nw"></div>';

    html += '<div class="wiki-canvas-block" data-block-index="' + i + '" style="' + posStyle + '">' +
      resizeHandles + blockHtml + '</div>';

    var bottom = y + (h || 200);
    if (bottom > maxBottom) maxBottom = bottom;
  });

  return html;
}

function wikiRenderEditBlocksHTML(blocks) {
  return wikiRenderCanvasBlocksHTML(blocks);
}

function wikiRenderBlockForEdit(block, index) {
  if (!block || !block.type) return '';
  var ctx = createRenderContext({ readOnly: false, blockIndex: index, depth: 0 });
  return wikiRenderBlockWithContext(block, index, ctx);
}

function initSlashCommandListener() {
  document.addEventListener('keydown', function(e) {
    if (!getWikiEditMode()) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
      var active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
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
      wikiAddBlock('image');
      var blocks = getActiveWikiBlocks();
      var last = blocks[blocks.length - 1];
      if (last && last.type === 'image') {
        last.data.src = detail.url;
        last.data.alt = detail.filename || '';
        setActiveWikiBlocks(blocks);
        pushHistory(blocks);
        wikiRenderEditBlocks();
      }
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
  var contentArea = $('wiki-content');
  if (!contentArea) return;
  contentArea.addEventListener('focus', function(e) {
    if (!e.target.classList || !e.target.classList.contains('wiki-inline-editor-content')) return;
    if (!getWikiEditMode()) return;
    var blockEl = e.target.closest('.wiki-block');
    if (!blockEl) return;
    var block = getActiveWikiBlocks()[parseInt(blockEl.dataset.blockIndex)];
    if (!block || block.type !== 'text') return;
    showFormattingToolbar(e.target);
  }, true);
  contentArea.addEventListener('blur', function(e) {
    if (!e.target.classList || !e.target.classList.contains('wiki-inline-editor-content')) return;
    hideFormattingToolbar();
  }, true);
  contentArea.addEventListener('click', function(e) {
    var toolbar = e.target.closest('.wiki-formatting-toolbar-wrap');
    if (toolbar) return;
    if (!e.target.classList || !e.target.classList.contains('wiki-inline-editor-content')) return;
    if (!getWikiEditMode()) return;
    var blockEl = e.target.closest('.wiki-block');
    if (!blockEl) return;
    var block = getActiveWikiBlocks()[parseInt(blockEl.dataset.blockIndex)];
    if (!block || block.type !== 'text') return;
    showFormattingToolbar(e.target);
  });
  document.addEventListener('selectionchange', function() {
    if (!getWikiEditMode()) return;
    var active = document.activeElement;
    if (!active || !active.classList || !active.classList.contains('wiki-inline-editor-content')) {
      hideFormattingToolbar();
      return;
    }
    var blockEl = active.closest('.wiki-block');
    if (!blockEl) return;
    var block = getActiveWikiBlocks()[parseInt(blockEl.dataset.blockIndex)];
    if (!block || block.type !== 'text') return;
    var sel = window.getSelection();
    if (sel && sel.toString().length > 0) {
      showFormattingToolbar(active);
    }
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

window.wikiDuplicateBlock = function(index) {
  var blocks = getActiveWikiBlocks();
  if (!blocks[index]) return;
  var dup = JSON.parse(JSON.stringify(blocks[index]));
  blocks.splice(index + 1, 0, dup);
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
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

window.wikiEditBlock = function(index) {
  const blocks = getActiveWikiBlocks();
  const block = blocks[index];
  if (!block) return;

  const type = block.type;
  const d = block.data || {};

  var fieldMap = registry.editFields(type, d);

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

  var tabHTML = '<div class="wiki-edit-tabs" style="display:flex;gap:10px;margin-bottom:15px;border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:10px;">' +
      '<button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById(\'wiki-edit-tab-content\').style.display=\'block\';document.getElementById(\'wiki-edit-tab-appearance\').style.display=\'none\';">Content</button>' +
      '<button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById(\'wiki-edit-tab-content\').style.display=\'none\';document.getElementById(\'wiki-edit-tab-appearance\').style.display=\'block\';">Appearance</button>' +
    '</div>' +
    '<div id="wiki-edit-tab-content" style="display:block;">' + fieldMap + '</div>' +
    '<div id="wiki-edit-tab-appearance" style="display:none;">' + appearanceHTML + '</div>';

  overlay.innerHTML = '<div class="wiki-edit-block-modal">' +
    '<div class="wiki-edit-modal-header"><h3>Edit ' + type.replace(/_/g,' ') + '</h3><button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'wiki-block-edit-overlay\').remove()">\u2715</button></div>' +
    '<div class="wiki-edit-modal-body-split">' +
      '<div class="wiki-edit-modal-body wiki-ed-fields">' + tabHTML + '</div>' +
      '<div class="wiki-live-preview-pane" id="wiki-live-preview-pane"></div>' +
    '</div>' +
    '<div class="wiki-edit-modal-footer"><button class="btn btn-secondary" onclick="document.getElementById(\'wiki-block-edit-overlay\').remove()">Cancel</button><button class="btn btn-primary" onclick="wikiSaveBlockEdit(' + index + ')">Save</button></div>' +
    '</div>';
  document.body.appendChild(overlay);
  overlay._blockData = d;

  // Setup Live Preview updating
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
      document.getElementById('wiki-live-preview-pane').innerHTML = '<div class="wiki-muted">Preview error: ' + err.message + '</div>';
    }
  };

  overlay.addEventListener('input', window.updateLivePreview);
  overlay.addEventListener('change', window.updateLivePreview);
  
  // Initial render
  window.updateLivePreview();
};

window.wikiSaveBlockEdit = function(index) {
  const blocks = getActiveWikiBlocks();
  const block = blocks[index];
  if (!block) return;

  const g = function(id) { return document.getElementById(id)?.value ?? ''; };
  const gl = function(id) { return document.getElementById(id)?.value?.trim() ?? ''; };
  const gLines = function(id) { return gl(id).split('\n').filter(Boolean); };
  const gCSV = function(id) { return gl(id).split(',').map(function(s) { return s.trim(); }).filter(Boolean); };
  const gRows = function(id) { return gl(id).split('\n').filter(Boolean).map(function(line) { return line.split('|').map(function(s) { return s.trim(); }); }); };

  const helpers = { g, gl, gLines, gCSV, gRows };
  const saved = registry.save(block.type, block.data, helpers);
  
  // Capture Appearance Settings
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

  document.getElementById('wiki-block-edit-overlay')?.remove();
  pushHistory(getActiveWikiBlocks());
  wikiRenderEditBlocks();
  toast('Block updated', 'success');
};

window.wikiDeleteBlock = function(index) {
  if (!confirm('Remove this block?')) return;
  var blocks = getActiveWikiBlocks();
  blocks.splice(index, 1);
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiDeleteSelected = function() {
  if (!selectedBlockIndices.size) return;
  if (!confirm('Remove ' + selectedBlockIndices.size + ' block(s)?')) return;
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
  var point = document.querySelector('.wiki-insert-point[data-insert-index="' + index + '"]');
  if (point) point.classList.add('selected');
  pendingInsertIndex = index;
  if (window.innerWidth <= 1024) {
    if (window.toast) toast('Select a block from the top menu to insert', 'success');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
  var existing = document.querySelectorAll('#wiki-mobile-picker-overlay, #wiki-mobile-picker-sheet');
  for (var i = 0; i < existing.length; i++) existing[i].remove();
  if (window.wikiInsertIndex === pendingInsertIndex) {
    window.wikiInsertIndex = null;
  }
};

window.wikiOpenMobilePicker = function(index) {
  try {
    window.wikiCloseMobilePicker();
    removeInsertMenus();
    window.wikiInsertIndex = index;

    var overlay = document.createElement('div');
    overlay.id = 'wiki-mobile-picker-overlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);z-index:9999998;opacity:1;pointer-events:auto;';
    overlay.onclick = function(e) { e.preventDefault(); e.stopPropagation(); window.wikiCloseMobilePicker(); };

    var sheet = document.createElement('div');
    sheet.id = 'wiki-mobile-picker-sheet';
    sheet.style.cssText = 'position:fixed;left:0;right:0;bottom:0;max-height:85vh;display:flex;flex-direction:column;background:' + (getComputedStyle(document.documentElement).getPropertyValue('--bg-surface') || '#1a1a2e') + ';z-index:9999999;border-radius:20px 20px 0 0;box-shadow:0 -10px 40px rgba(0,0,0,0.6);padding-bottom:env(safe-area-inset-bottom);transform:translateY(0);';

    var header = document.createElement('div');
    header.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:1.1rem;flex-shrink:0;';
    var title = document.createElement('strong');
    title.style.color = 'var(--text-primary)';
    title.textContent = 'Add Block';
    var closeBtn = document.createElement('button');
    closeBtn.innerHTML = '&times;';
    closeBtn.style.cssText = 'background:none;border:none;color:var(--text-muted);font-size:1.5rem;cursor:pointer;line-height:1;padding:4px 8px;min-width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;';
    closeBtn.onclick = function(e) { e.preventDefault(); e.stopPropagation(); window.wikiCloseMobilePicker(); };
    header.appendChild(title);
    header.appendChild(closeBtn);

    var content = document.createElement('div');
    content.style.cssText = 'overflow-y:auto;padding:16px 20px;flex:1;-webkit-overflow-scrolling:touch;';

    var cats = registry.categorized();
    var catNames = Object.keys(cats);
    catNames.forEach(function(cat) {
      var catDiv = document.createElement('div');
      catDiv.style.cssText = 'font-size:0.75rem;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;padding:8px 0 4px;margin-top:8px;';
      catDiv.textContent = cat;
      content.appendChild(catDiv);

      cats[cat].forEach(function(b) {
        var btn = document.createElement('button');
        btn.textContent = b.label;
        btn.setAttribute('data-block-type', b.type);
        btn.style.cssText = 'display:block;width:100%;text-align:left;padding:14px 16px;margin:4px 0;border:1px solid var(--border);border-radius:8px;background:var(--bg-raised);color:var(--text-primary);font-size:0.95rem;cursor:pointer;min-height:48px;';
        btn.onclick = function(e) { e.preventDefault(); e.stopPropagation(); window.wikiCloseMobilePicker(); window.wikiAddBlock(b.type, index); };
        content.appendChild(btn);
      });
    });

    sheet.appendChild(header);
    sheet.appendChild(content);

    document.body.appendChild(overlay);
    document.body.appendChild(sheet);
  } catch(e) {
    console.error('Mobile block picker error:', e);
  }
};

window.wikiAddBlock = function(type, insertIndex) {
  var blocks = getActiveWikiBlocks();
  var insertAt;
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
  document.querySelectorAll('.wiki-insert-point.selected').forEach(function(el) {
    el.classList.remove('selected');
  });

  var newBlock = registry.createBlock(type);
  newBlock.data.layout = { mode: 'flow' };

  blocks.splice(insertAt, 0, newBlock);
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
  var dd = document.getElementById('wiki-add-block-dropdown');
  if (dd) dd.classList.remove('wiki-dropdown-open');
  var ddInline = document.getElementById('wiki-inline-add-dropdown');
  if (ddInline) ddInline.classList.remove('wiki-dropdown-open');
  removeInsertMenus();
  toggleInsertMode(false);
  setTimeout(function() {
    var newBlockEl = document.querySelector('.wiki-flow-block-wrap[data-block-index="' + insertAt + '"]');
    if (newBlockEl) {
      newBlockEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      newBlockEl.classList.add('wiki-canvas-flash');
      setTimeout(function() { newBlockEl.classList.remove('wiki-canvas-flash'); }, 1200);
      if (isInlineType(type)) {
        wikiEditBlockInline(insertAt, newBlockEl);
      } else {
        wikiEditBlock(insertAt);
      }
    }
  }, 50);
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
      items += '<button class="wiki-dropdown-item" onclick="wikiAddBlock(\'' + b.type + '\', wikiInsertIndex)" data-block-type="' + b.type + '">' + wikiEscape(b.label) + '</button>';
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
      items += '<button class="wiki-dropdown-item" onclick="wikiDoInsertSide(\'' + b.type + '\', ' + index + ', \'' + side + '\')">' + wikiEscape(b.label) + '</button>';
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

window.wikiMoveBlockUp = function(index) {
  var blocks = getActiveWikiBlocks();
  if (index <= 0) return;
  var temp = blocks[index];
  blocks[index] = blocks[index - 1];
  blocks[index - 1] = temp;
  if (blocks[index].data && blocks[index].data.layout) blocks[index].data.layout.z = index;
  if (blocks[index - 1].data && blocks[index - 1].data.layout) blocks[index - 1].data.layout.z = index - 1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
};

window.wikiMoveBlockDown = function(index) {
  var blocks = getActiveWikiBlocks();
  if (index >= blocks.length - 1) return;
  var temp = blocks[index];
  blocks[index] = blocks[index + 1];
  blocks[index + 1] = temp;
  if (blocks[index].data && blocks[index].data.layout) blocks[index].data.layout.z = index;
  if (blocks[index + 1].data && blocks[index + 1].data.layout) blocks[index + 1].data.layout.z = index + 1;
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
      x = Math.max(0, blockRect.left - bodyRect.left);
      y = blockRect.top - bodyRect.top + readBody.scrollTop;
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



// --- JSON EDITOR MODE LOGIC ---
window.wikiToggleJsonMode = function() {
  if (!jsonMode) {
    var contentArea = document.getElementById('wiki-content');
    if (!contentArea) return;
    
    // Inject UI if not exists
    if (!document.getElementById('json-editor-view')) {
      var jsonHtml = `
        <div id="json-editor-view" style="display:none; flex-direction:column; height:100%; width:100%;">
          <div style="display:flex; justify-content:space-between; padding:10px; background:var(--bg-raised); border-bottom:1px solid rgba(255,255,255,0.1);">
            <div style="display:flex; gap:10px;">
              <button id="json-btn-format" class="btn btn-secondary btn-sm">Format</button>
              <button id="json-btn-validate" class="btn btn-secondary btn-sm">Validate</button>
            </div>
            <div style="display:flex; gap:10px;">
              <button id="json-btn-reset" class="btn btn-danger btn-sm">Reset</button>
              <button id="json-btn-download" class="btn btn-secondary btn-sm">Download .json</button>
              <label class="btn btn-primary btn-sm" style="margin:0;cursor:pointer;">
                Upload .json <input type="file" id="json-upload" accept=".json" style="display:none;">
              </label>
            </div>
          </div>
          <div id="json-media-section" style="display:none; padding:15px; background:rgba(239, 68, 68, 0.1); border-bottom:1px solid rgba(239, 68, 68, 0.2);">
            <h4 style="margin-top:0; color:#fca5a5; margin-bottom:10px;">Missing Required Media Assets</h4>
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
          window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Formatted successfully', type: 'success'}}));
        } else {
          window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Cannot format invalid JSON', type: 'error'}}));
        }
      });
      document.getElementById('json-btn-validate').addEventListener('click', function() {
        window.validateJsonContent(true);
      });
      document.getElementById('json-btn-reset').addEventListener('click', function() {
        if (!confirm('Discard all changes and reset to original page?')) return;
        jsonAceEditor.setValue(JSON.stringify(jsonOriginalBlocks, null, 2), -1);
        localStorage.removeItem('wiki_json_draft_' + window.getActiveWikiPageSlug());
        window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Reset to original', type: 'success'}}));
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
            window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'File uploaded', type: 'success'}}));
          } catch(err) {
            window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Upload failed: ' + err.message, type: 'error'}}));
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });
    }

    jsonMode = true;
    
    // Hide standard editable canvas elements
    var editableEls = contentArea.querySelectorAll('.wiki-editable');
    for (var i = 0; i < editableEls.length; i++) editableEls[i].style.display = 'none';
    
    // Disable Add block dropdown and undo/redo temporarily
    var addBtn = document.getElementById('wiki-add-block-btn');
    if (addBtn) addBtn.style.display = 'none';
    
    document.getElementById('json-editor-view').style.display = 'flex';
    document.getElementById('btn-edit-json').innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Visual Mode';
    
    // Change Save button behavior
    var saveBtn = document.querySelector('.wiki-edit-sidebar-btn[onclick="wikiSaveBlocks()"]');
    if (saveBtn) {
      saveBtn.setAttribute('onclick', 'window.wikiJsonShowDiff()');
    }

    if (!jsonAceEditor && window.ace) {
      ace.config.set('basePath', 'https://cdn.jsdelivr.net/npm/ace-builds@1.32.7/src-min-noconflict/');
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
      jsonOriginalBlocks = JSON.parse(JSON.stringify(blocks));
      var draft = localStorage.getItem('wiki_json_draft_' + window.getActiveWikiPageSlug());
      if (draft) {
        jsonAceEditor.setValue(draft, -1);
        window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Restored unsaved draft', type: 'success'}}));
      } else {
        jsonAceEditor.setValue(JSON.stringify(blocks, null, 2), -1);
      }
      setTimeout(() => jsonAceEditor.resize(), 100);
    }
    
  } else {
    jsonMode = false;
    var jsonView = document.getElementById('json-editor-view');
    if (jsonView) jsonView.style.display = 'none';
    
    var contentArea = document.getElementById('wiki-content');
    if (contentArea) {
      var editableEls = contentArea.querySelectorAll('.wiki-editable');
      for (var i = 0; i < editableEls.length; i++) editableEls[i].style.display = '';
    }
    
    var addBtn = document.getElementById('wiki-add-block-btn');
    if (addBtn) addBtn.style.display = '';
    
    var btnEditJson = document.getElementById('btn-edit-json');
    if (btnEditJson) {
      btnEditJson.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:4px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Edit JSON';
    }
    
    var saveBtn = document.querySelector('.wiki-edit-sidebar-btn[onclick="window.wikiJsonShowDiff()"]');
    if (saveBtn) {
      saveBtn.setAttribute('onclick', 'wikiSaveBlocks()');
    }
    
    // Render visual blocks
    if (typeof wikiRenderEditBlocks === 'function') {
      wikiRenderEditBlocks();
    } else if (window.wikiRenderEditBlocks) {
      window.wikiRenderEditBlocks();
    }
  }
};

window.getActiveWikiBlocksGlobal = function() {
  // Try to use the state module directly if we bound it, otherwise use fallback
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
  if (!data) {
    if (showToast) window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Invalid JSON syntax', type: 'error'}}));
    return false;
  }
  if (!Array.isArray(data)) {
    if (showToast) window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'JSON must be an array of blocks', type: 'error'}}));
    return false;
  }
  
  var mediaMissing = [];
  
  for (var i = 0; i < data.length; i++) {
    var blk = data[i];
    if (!blk.id) {
       window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Block at index ' + i + ' is missing id', type: 'error'}}));
       return false;
    }
    if (!blk.type) {
       window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Block ' + blk.id + ' is missing type', type: 'error'}}));
       return false;
    }
    
    if (blk.type === 'image' || blk.type === 'video') {
      if (!blk.data || !blk.data.url) mediaMissing.push(blk);
    }
    if (blk.type === 'gallery' && blk.data && Array.isArray(blk.data.images)) {
      blk.data.images.forEach((img, idx) => {
        if (!img.url) mediaMissing.push({ id: blk.id + '-img-' + idx, parentId: blk.id, type: 'gallery-image', index: idx });
      });
    }
  }
  
  var mediaSec = document.getElementById('json-media-section');
  var mediaList = document.getElementById('json-media-list');
  if (mediaMissing.length > 0) {
    mediaSec.style.display = 'block';
    var h = '';
    mediaMissing.forEach(m => {
      var title = m.parentId ? 'Gallery Image ' + (m.index + 1) + ' (Block ' + m.parentId + ')' : (m.type === 'video' ? 'Video' : 'Image') + ' Block ' + m.id;
      h += '<div class="media-upload-item" style="display:flex; justify-content:space-between; align-items:center; background:rgba(0,0,0,0.2); padding:10px; border-radius:4px;">';
      h += '<div class="media-upload-info"><div style="font-weight:600; color:#fff;">' + window.esc(title) + '</div><div style="font-size:0.8rem; color:#fca5a5;">Missing media URL</div></div>';
      h += '<label class="btn btn-primary btn-sm" style="margin:0;cursor:pointer;">Upload<input type="file" id="json-media-upload-' + m.id + '" style="display:none;" accept="image/*,video/*" onchange="window.handleJsonMediaUpload(event, \'' + m.id + '\', \'' + (m.parentId || '') + '\', ' + (m.index !== undefined ? m.index : -1) + ')"></label>';
      h += '</div>';
    });
    mediaList.innerHTML = h;
    if (showToast) window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Missing media assets found', type: 'error'}}));
    return false;
  } else {
    mediaSec.style.display = 'none';
  }

  if (showToast) window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'JSON is valid', type: 'success'}}));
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
    var data = await res.json();
    if (data.error) throw new Error(data.error);
    
    var editorData = window.getEditorJson();
    if (!editorData) throw new Error('JSON became invalid during upload');
    
    if (parentId) {
      var p = editorData.find(b => b.id === parentId);
      if (p && p.data && p.data.images && p.data.images[index]) p.data.images[index].url = data.url;
    } else {
      var b = editorData.find(b => b.id === blockId);
      if (b) {
        if (!b.data) b.data = {};
        b.data.url = data.url;
      }
    }
    
    jsonAceEditor.setValue(JSON.stringify(editorData, null, 2), -1);
    window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Media uploaded and linked', type: 'success'}}));
    window.validateJsonContent(false);
  } catch(err) {
    window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Upload failed: ' + err.message, type: 'error'}}));
    btn.textContent = 'Upload';
  }
};

window.esc = function(s) {
  if (!s) return '';
  return s.toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
};

window.wikiJsonShowDiff = function() {
  if (!window.validateJsonContent(true)) return;
  var newBlocks = window.getEditorJson();
  if (!newBlocks) return;
  
  var add = 0, mod = 0, del = 0;
  var h = '';
  
  var oldMap = {}; jsonOriginalBlocks.forEach(b => oldMap[b.id] = b);
  var newMap = {}; newBlocks.forEach(b => newMap[b.id] = b);
  
  newBlocks.forEach(nb => {
    var ob = oldMap[nb.id];
    if (!ob) {
      add++;
      h += '<div style="margin-bottom:8px; display:flex; align-items:center; gap:10px; background:rgba(34, 197, 94, 0.1); padding:8px; border-radius:4px;">';
      h += '<span style="background:rgba(34, 197, 94, 0.2); color:#4ade80; padding:2px 6px; border-radius:4px; font-weight:600; font-size:0.75rem;">ADD</span>';
      h += '<span style="color:#fff; font-size:0.9rem;"><strong>' + window.esc(nb.type) + '</strong> New block added</span>';
      h += '</div>';
    } else if (JSON.stringify(ob) !== JSON.stringify(nb)) {
      mod++;
      h += '<div style="margin-bottom:8px; display:flex; align-items:center; gap:10px; background:rgba(234, 179, 8, 0.1); padding:8px; border-radius:4px;">';
      h += '<span style="background:rgba(234, 179, 8, 0.2); color:#facc15; padding:2px 6px; border-radius:4px; font-weight:600; font-size:0.75rem;">MOD</span>';
      h += '<span style="color:#fff; font-size:0.9rem;"><strong>' + window.esc(nb.type) + '</strong> Block modified</span>';
      h += '</div>';
    }
  });
  jsonOriginalBlocks.forEach(ob => {
    if (!newMap[ob.id]) {
      del++;
      h += '<div style="margin-bottom:8px; display:flex; align-items:center; gap:10px; background:rgba(239, 68, 68, 0.1); padding:8px; border-radius:4px;">';
      h += '<span style="background:rgba(239, 68, 68, 0.2); color:#f87171; padding:2px 6px; border-radius:4px; font-weight:600; font-size:0.75rem;">DEL</span>';
      h += '<span style="color:#fff; font-size:0.9rem;"><strong>' + window.esc(ob.type) + '</strong> Block deleted</span>';
      h += '</div>';
    }
  });
  
  if (add === 0 && mod === 0 && del === 0 && jsonOriginalBlocks.length === newBlocks.length) {
    window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'No changes detected', type: 'success'}}));
    return;
  }
  
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-json-diff-overlay';
  overlay.style.zIndex = '999999';
  
  var sumHtml = '<div style="display:flex;gap:15px;margin-bottom:15px;font-weight:600;font-size:0.9rem;">';
  sumHtml += '<div style="color:#4ade80;">+ ' + add + ' Added</div>';
  sumHtml += '<div style="color:#facc15;">~ ' + mod + ' Modified</div>';
  sumHtml += '<div style="color:#f87171;">- ' + del + ' Deleted</div>';
  sumHtml += '</div>';
  
  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:600px; max-height:80vh; display:flex; flex-direction:column;">' +
    '<div class="wiki-edit-modal-header"><h3>Review JSON Changes</h3><button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'wiki-json-diff-overlay\').remove()">&#x2715;</button></div>' +
    '<div class="wiki-edit-modal-body" style="padding:16px; overflow-y:auto; flex:1;">' + sumHtml + h + '</div>' +
    '<div class="wiki-edit-modal-footer"><button class="btn btn-secondary" onclick="document.getElementById(\'wiki-json-diff-overlay\').remove()">Cancel</button><button class="btn btn-primary" onclick="window.wikiJsonSubmitEdit()">Save & Submit</button></div>' +
    '</div>';
    
  document.body.appendChild(overlay);
};

window.wikiJsonSubmitEdit = function() {
  var newBlocks = window.getEditorJson();
  if (!newBlocks) return;
  
  var pageRef = window.getActiveWikiPageSlug();
  if (!pageRef || pageRef === 'unknown') return;
  
  document.getElementById('wiki-json-diff-overlay').remove();
  
  var payload = {
    blocks: newBlocks,
    new_content_blocks: newBlocks,
    reason: 'Bulk JSON Editor update'
  };
  
  window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Submitting changes...', type: 'info'}}));
  fetch('/api/wiki/pages/' + pageRef + '/edit-request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(r => r.json()).then(res => {
    if (res.error) throw new Error(res.error);
    window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Changes saved successfully!', type: 'success'}}));
    localStorage.removeItem('wiki_json_draft_' + pageRef);
    
    // Switch back to visual mode and apply new blocks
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
    window.dispatchEvent(new CustomEvent('toast', {detail: {msg: 'Failed to save: ' + err.message, type: 'error'}}));
  });
};
