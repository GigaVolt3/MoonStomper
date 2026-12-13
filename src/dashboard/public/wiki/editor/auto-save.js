import { getActiveWikiPage, getActiveWikiBlocks } from '../state.js';

var saveTimer = null;
var SAVE_DELAY = 2000;
var STORAGE_KEY = 'wiki_draft_';

export function scheduleAutoSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doAutoSave, SAVE_DELAY);
}

function doAutoSave() {
  var page = getActiveWikiPage();
  if (!page || !page.id) return;
  var blocks = getActiveWikiBlocks();
  try {
    var data = {
      blocks: blocks,
      savedAt: Date.now(),
      pageTitle: page.title,
      pageSlug: page.slug
    };
    localStorage.setItem(STORAGE_KEY + page.id, JSON.stringify(data));
    showAutoSaveIndicator('saved');
  } catch (e) {
    console.warn('[Wiki] Auto-save failed:', e);
    showAutoSaveIndicator('error');
  }
}

export function loadDraft(pageId) {
  try {
    var raw = localStorage.getItem(STORAGE_KEY + pageId);
    if (!raw) return null;
    var data = JSON.parse(raw);
    if (!data.blocks || !data.savedAt) return null;
    var age = Date.now() - data.savedAt;
    if (age > 7 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(STORAGE_KEY + pageId);
      return null;
    }
    return data;
  } catch (e) {
    return null;
  }
}

export function clearDraft(pageId) {
  localStorage.removeItem(STORAGE_KEY + pageId);
}

export function hasDraft(pageId) {
  return !!localStorage.getItem(STORAGE_KEY + pageId);
}

export function getDraftAge(pageId) {
  try {
    var raw = localStorage.getItem(STORAGE_KEY + pageId);
    if (!raw) return null;
    var data = JSON.parse(raw);
    return Date.now() - data.savedAt;
  } catch (e) {
    return null;
  }
}

function showAutoSaveIndicator(status) {
  var indicator = document.getElementById('wiki-autosave-indicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'wiki-autosave-indicator';
    indicator.className = 'wiki-autosave-indicator';
    document.body.appendChild(indicator);
  }
  if (status === 'saved') {
    var t = new Date();
    var hh = String(t.getHours()).padStart(2, '0');
    var mm = String(t.getMinutes()).padStart(2, '0');
    indicator.textContent = 'Draft saved ' + hh + ':' + mm;
    indicator.className = 'wiki-autosave-indicator wiki-autosave-saved';
  } else if (status === 'error') {
    indicator.textContent = 'Save failed';
    indicator.className = 'wiki-autosave-indicator wiki-autosave-error';
  } else if (status === 'saving') {
    indicator.textContent = 'Saving...';
    indicator.className = 'wiki-autosave-indicator wiki-autosave-saving';
  }
  indicator.style.display = 'block';
  clearTimeout(indicator._hideTimer);
  indicator._hideTimer = setTimeout(function() {
    indicator.style.display = 'none';
  }, 2000);
}

window.addEventListener('beforeunload', function() {
  var page = getActiveWikiPage();
  if (page && page.id) doAutoSave();
});
