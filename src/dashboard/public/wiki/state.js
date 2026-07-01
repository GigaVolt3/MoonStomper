let activeWikiPage = null;
let activeWikiBlocks = [];
let wikiEditMode = false;
let wikiUserRole = 'viewer';
let wikiCategoriesCache = null;
let wikiCategoriesCacheTime = 0;
var CATEGORIES_CACHE_TTL = 60000;

export function getActiveWikiPage() { return activeWikiPage; }
export function setActiveWikiPage(p) { activeWikiPage = p; }
export function getActiveWikiBlocks() { return activeWikiBlocks; }
export function setActiveWikiBlocks(b) { activeWikiBlocks = b; }
export function getWikiEditMode() { return wikiEditMode; }
export function setWikiEditMode(v) { wikiEditMode = v; }
export function getWikiUserRole() { return wikiUserRole; }
export function setWikiUserRole(r) { wikiUserRole = r; }

export function getCachedCategories() {
  if (wikiCategoriesCache && (Date.now() - wikiCategoriesCacheTime) < CATEGORIES_CACHE_TTL) {
    return wikiCategoriesCache;
  }
  return null;
}
export function setCachedCategories(cats) {
  wikiCategoriesCache = cats;
  wikiCategoriesCacheTime = Date.now();
}
