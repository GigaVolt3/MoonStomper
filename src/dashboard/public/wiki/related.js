import { delegate } from '../js/delegated.js';
import { wikiEscape } from './helpers.js';

delegate('click', {
  'wiki.related.navigate': function (el) { window.wikiSearchNavigate(el.dataset.slug); }
});

export function findRelatedPages(currentPage, allPages) {
  var currentTags = (currentPage.tags || '').split(',').map(function(t) { return t.trim().toLowerCase(); }).filter(Boolean);
  var currentCat = (currentPage.category || '').toLowerCase();
  var currentPageType = currentPage.page_type || '';

  return allPages
    .filter(function(p) {
      return p.slug !== currentPage.slug && p.status === 'published';
    })
    .map(function(p) {
      var score = 0;
      if ((p.category || '').toLowerCase() === currentCat) score += 3;
      var pTags = (p.tags || '').split(',').map(function(t) { return t.trim().toLowerCase(); }).filter(Boolean);
      currentTags.forEach(function(t) {
        if (pTags.indexOf(t) >= 0) score += 2;
      });
      if ((p.page_type || '') === currentPageType) score += 1;
      return { page: p, score: score };
    })
    .filter(function(item) { return item.score > 0; })
    .sort(function(a, b) { return b.score - a.score; })
    .slice(0, 4);
}

export function renderRelatedPages(currentPage, allPages) {
  var related = findRelatedPages(currentPage, allPages);
  if (related.length === 0) return '';
  return '<div class="wiki-related-section" style="margin-top:2rem;border-top:1px solid var(--border);padding-top:1.5rem;"><h3 class="wiki-section-title" style="font-family:\'Cinzel\',serif;font-size:1rem;font-weight:700;color:var(--text-primary);margin-bottom:0.75rem;">Related Pages</h3><div class="wiki-data-grid">' + related.map(function(item) {
    var p = item.page;
    var summary = p.summary ? ' \u2014 ' + String(p.summary).substring(0, 80) + '...' : '';
    return '<button class="wiki-data-card" data-click="wiki.related.navigate" data-slug="' + wikiEscape(String(p.slug)) + '" style="cursor:pointer;text-align:left;"><div class="wiki-card-head"><h3>' + String(p.title).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</h3><p>' + String(p.category || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + summary + '</p></div></button>';
  }).join('') + '</div></div>';
}
