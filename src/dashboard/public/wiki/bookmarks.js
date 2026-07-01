var BM_KEY = 'wiki-bookmarks';
var HIST_KEY = 'wiki-history';
var MAX_HISTORY = 100;

function safeGet(key) {
  try {
    var raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function safeSet(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {}
}

export function getBookmarks() {
  return safeGet(BM_KEY);
}

export function isBookmarked(pageId) {
  return getBookmarks().some(function(b) { return b.pageId === pageId; });
}

export function addBookmark(page) {
  var bookmarks = getBookmarks();
  if (bookmarks.some(function(b) { return b.pageId === page.id; })) return false;
  bookmarks.unshift({
    pageId: page.id,
    title: page.title,
    slug: page.slug,
    savedAt: Date.now()
  });
  safeSet(BM_KEY, bookmarks);
  return true;
}

export function removeBookmark(pageId) {
  var bookmarks = getBookmarks();
  var idx = bookmarks.findIndex(function(b) { return b.pageId === pageId; });
  if (idx === -1) return false;
  bookmarks.splice(idx, 1);
  safeSet(BM_KEY, bookmarks);
  return true;
}

export function getHistory() {
  return safeGet(HIST_KEY);
}

export function recordVisit(page) {
  var history = getHistory();
  history = history.filter(function(h) { return h.pageId !== page.id; });
  history.unshift({
    pageId: page.id,
    title: page.title,
    slug: page.slug,
    readAt: Date.now()
  });
  if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
  safeSet(HIST_KEY, history);
}

export function clearHistory() {
  safeSet(HIST_KEY, []);
}
