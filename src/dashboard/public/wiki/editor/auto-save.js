import { getActiveWikiPage, getActiveWikiBlocks, getWikiUserRole } from '../state.js';
import { formatSavedTime } from '../offline-cache.js';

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
    showDraftSavedIndicator(data.savedAt);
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

var TRUSTED_DRAFT_ROLES = ['trusted_editor', 'moderator', 'admin'];

function ensureIndicator() {
  var indicator = document.getElementById('wiki-autosave-indicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'wiki-autosave-indicator';
    indicator.className = 'wiki-autosave-indicator';
    indicator.setAttribute('role', 'status');
    indicator.setAttribute('aria-live', 'polite');
    document.body.appendChild(indicator);
  }
  return indicator;
}

// W7: the draft indicator is a plain, persistent "Draft saved HH:MM" from the
// stored savedAt. Member drafts live on this device only, so they say so.
export function showDraftSavedIndicator(savedAt) {
  var indicator = ensureIndicator();
  var time = formatSavedTime(savedAt);
  var trusted = TRUSTED_DRAFT_ROLES.indexOf(getWikiUserRole()) >= 0;
  indicator.textContent = 'Draft saved' + (trusted ? '' : ' on this device') + (time ? ' ' + time : '');
  indicator.className = 'wiki-autosave-indicator wiki-autosave-saved';
  indicator.style.display = 'block';
  clearTimeout(indicator._hideTimer);
}

function showAutoSaveIndicator(status) {
  var indicator = ensureIndicator();
  if (status === 'error') {
    indicator.textContent = 'Save failed';
    indicator.className = 'wiki-autosave-indicator wiki-autosave-error';
  } else if (status === 'saving') {
    indicator.textContent = 'Saving...';
    indicator.className = 'wiki-autosave-indicator wiki-autosave-saving';
  } else {
    showDraftSavedIndicator(Date.now());
    return;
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
