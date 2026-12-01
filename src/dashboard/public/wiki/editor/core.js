import { getActiveWikiBlocks, setActiveWikiBlocks } from '../state.js';

var history = [];
var historyIndex = -1;
var maxHistory = 20;
var isUndoRedo = false;
var _lastPushTime = 0;
var _pendingPush = null;
var PUSH_DEBOUNCE = 1500;

export function pushHistory(blocks) {
  if (isUndoRedo) return;
  var now = Date.now();
  if (now - _lastPushTime < PUSH_DEBOUNCE) {
    if (_pendingPush) clearTimeout(_pendingPush);
    _pendingPush = setTimeout(function() {
      _pendingPush = null;
      _doPushHistory(blocks);
    }, PUSH_DEBOUNCE);
    return;
  }
  _doPushHistory(blocks);
}

function _doPushHistory(blocks) {
  if (isUndoRedo) return;
  var snapshot = typeof structuredClone === 'function' ? structuredClone(blocks) : JSON.parse(JSON.stringify(blocks));
  history = history.slice(0, historyIndex + 1);
  history.push(snapshot);
  if (history.length > maxHistory) history.shift();
  historyIndex = history.length - 1;
  _lastPushTime = Date.now();
}

export function undo() {
  if (historyIndex <= 0) return false;
  historyIndex--;
  var blocks = JSON.parse(JSON.stringify(history[historyIndex]));
  isUndoRedo = true;
  setActiveWikiBlocks(blocks);
  isUndoRedo = false;
  return true;
}

export function redo() {
  if (historyIndex >= history.length - 1) return false;
  historyIndex++;
  var blocks = JSON.parse(JSON.stringify(history[historyIndex]));
  isUndoRedo = true;
  setActiveWikiBlocks(blocks);
  isUndoRedo = false;
  return true;
}

export function canUndo() { return historyIndex > 0; }
export function canRedo() { return historyIndex < history.length - 1; }

export function clearHistory() {
  history = [];
  historyIndex = -1;
}

export function getHistoryState() {
  return { canUndo: canUndo(), canRedo: canRedo(), position: historyIndex, total: history.length };
}

window.wikiUndo = function() {
  if (undo()) {
    var event = new CustomEvent('wiki-blocks-changed');
    document.dispatchEvent(event);
  }
};

window.wikiRedo = function() {
  if (redo()) {
    var event = new CustomEvent('wiki-blocks-changed');
    document.dispatchEvent(event);
  }
};
