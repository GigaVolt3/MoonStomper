import { getWikiEditMode } from '../state.js';

var shortcuts = [];
var enabled = false;

export function initKeyboardShortcuts() {
  if (enabled) return;
  enabled = true;

  registerShortcut({ key: 'z', ctrl: true, action: 'undo', label: 'Undo' });
  registerShortcut({ key: 'z', ctrl: true, shift: true, action: 'redo', label: 'Redo' });
  registerShortcut({ key: 'y', ctrl: true, action: 'redo', label: 'Redo' });
  registerShortcut({ key: 's', ctrl: true, action: 'save', label: 'Save' });
  registerShortcut({ key: 'k', ctrl: true, action: 'search', label: 'Search' });
  registerShortcut({ key: 'Escape', action: 'escape', label: 'Close' });

  document.addEventListener('keydown', handleKeydown);
}

export function registerShortcut(shortcut) {
  shortcuts.push(shortcut);
}

export function destroyKeyboardShortcuts() {
  enabled = false;
  document.removeEventListener('keydown', handleKeydown);
  shortcuts = [];
}

function handleKeydown(e) {
  var isCtrl = e.ctrlKey || e.metaKey;
  for (var i = 0; i < shortcuts.length; i++) {
    var s = shortcuts[i];
    var keyMatch = e.key.toLowerCase() === s.key.toLowerCase();
    var ctrlMatch = isCtrl === !!s.ctrl;
    var shiftMatch = e.shiftKey === !!s.shift;
    if (keyMatch && ctrlMatch && shiftMatch) {
      e.preventDefault();
      executeAction(s.action);
      return;
    }
  }
}

function executeAction(action) {
  switch (action) {
    case 'undo':
      if (getWikiEditMode() && window.wikiUndo) window.wikiUndo();
      break;
    case 'redo':
      if (getWikiEditMode() && window.wikiRedo) window.wikiRedo();
      break;
    case 'save':
      if (getWikiEditMode() && window.wikiSaveBlocks) window.wikiSaveBlocks();
      break;
    case 'search':
      if (window.wikiShowSearch) window.wikiShowSearch();
      break;
    case 'escape':
      var slashMenu = document.getElementById('wiki-slash-menu');
      if (slashMenu) { slashMenu.remove(); return; }
      var editOverlay = document.getElementById('wiki-block-edit-overlay');
      if (editOverlay) { editOverlay.remove(); return; }
      break;
  }
}
