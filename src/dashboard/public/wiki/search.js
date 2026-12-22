import { api } from './context.js';
import { wikiEscape, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { getTemplates } from './templates.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.search.close-overlay': function (el) {
    wikiCloseOverlay(el.dataset.overlayId);
  },
  'wiki.search.navigate': function (el) { window.wikiSearchNavigate(el.dataset.slug); },
  'wiki.search.clear-filters': function () {
    ['wiki-search-input', 'wiki-search-tag'].forEach(function(id) {
      var inp = document.getElementById(id);
      if (inp) inp.value = '';
    });
    var cat = document.getElementById('wiki-search-cat');
    if (cat) cat.value = '';
    var type = document.getElementById('wiki-search-type');
    if (type) type.value = '';
    var pve = document.getElementById('wiki-search-pve');
    if (pve) pve.checked = false;
    var beg = document.getElementById('wiki-search-beginner');
    if (beg) beg.checked = false;
    var input = document.getElementById('wiki-search-input');
    if (input) {
      input.dispatchEvent(new Event('input'));
      input.focus();
    }
  }
});

window.wikiShowSearch = async function() {
  const categories = await api('/api/wiki/categories') || [];
  if (document.getElementById('wiki-search-overlay')) wikiCloseOverlay('wiki-search-overlay');
  const catOptions = categories.map(function(c) { return '<option value="' + wikiEscape(c.name) + '">' + wikiEscape(c.name) + '</option>'; }).join('');

  // Page types come from the same templates the create dialog offers, plus
  // the legacy standard/build type names older pages still carry.
  const typeEntries = [];
  const seenTypes = {};
  getTemplates().forEach(function(t) {
    if (!seenTypes[t.name]) {
      seenTypes[t.name] = true;
      typeEntries.push({ value: t.name, label: t.label });
    }
  });
  [{ value: 'standard', label: 'Standard' }, { value: 'build', label: 'Build Guide' }].forEach(function(t) {
    if (!seenTypes[t.value]) {
      seenTypes[t.value] = true;
      typeEntries.push(t);
    }
  });
  const typeOptions = typeEntries.map(function(t) {
    return '<option value="' + wikiEscape(t.value) + '">' + wikiEscape(t.label) + '</option>';
  }).join('');

  const overlay = document.createElement('div');
  overlay.id = 'wiki-search-overlay';
  overlay.className = 'modal-overlay wiki-overlay wiki-overlay-start';
  overlay.innerHTML = '<div class="wiki-search-modal" aria-label="Search wiki pages"><div class="wiki-search-header"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg><input type="text" id="wiki-search-input" class="wiki-search-input" placeholder="Search wiki pages..." aria-label="Search wiki pages"><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.search.close-overlay" data-overlay-id="wiki-search-overlay" aria-label="Close">\u2715</button></div><div class="wiki-search-filters"><select id="wiki-search-cat" aria-label="Category filter"><option value="">All Categories</option>' + catOptions + '</select><select id="wiki-search-type" aria-label="Type filter"><option value="">All Types</option>' + typeOptions + '</select><input id="wiki-search-tag" class="wiki-search-tag-input" placeholder="Tag filter..." aria-label="Tag filter"><label class="wiki-search-check"><input type="checkbox" id="wiki-search-pve"> PvE</label><label class="wiki-search-check"><input type="checkbox" id="wiki-search-beginner"> Beginner</label></div><div class="wiki-search-results" id="wiki-search-results"><p class="wiki-muted" style="padding:16px;">Type to search...</p></div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);

  var debounceTimer;
  const doSearch = async function() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async function() {
      const q = document.getElementById('wiki-search-input')?.value?.trim() || '';
      const category = document.getElementById('wiki-search-cat')?.value || '';
      const type = document.getElementById('wiki-search-type')?.value || '';
      const tag = document.getElementById('wiki-search-tag')?.value?.trim() || '';
      const pve = document.getElementById('wiki-search-pve')?.checked ? '1' : '';
      const beginner = document.getElementById('wiki-search-beginner')?.checked ? '1' : '';

      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (category) params.set('category', category);
      if (type) params.set('page_type', type);
      if (tag) params.set('tag', tag);
      if (pve) params.set('pve', pve);
      if (beginner) params.set('beginner', beginner);

      const results = await api('/api/wiki/search?' + params.toString());
      const container = document.getElementById('wiki-search-results');
      if (!container || container.isConnected === false) return;
      if (!results || !results.length) {
        container.innerHTML = '<div class="empty-state" style="padding:16px;"><p class="wiki-muted">No results found.</p><button type="button" class="btn btn-secondary btn-sm" data-click="wiki.search.clear-filters">Clear filters</button></div>';
        return;
      }
      container.innerHTML = '<p class="wiki-muted" style="padding:4px 16px 0;">' + results.length + ' result' + (results.length === 1 ? '' : 's') + '</p>' + results.map(function(r) {
        return '<button class="wiki-search-result" data-click="wiki.search.navigate" data-slug="' + wikiEscape(r.slug) + '"><strong>' + wikiEscape(r.title) + '</strong><span>' + wikiEscape(r.category) + ' &middot; v' + r.version + (r.patch_version ? ' &middot; Patch ' + wikiEscape(r.patch_version) : '') + (r.needs_update ? ' &middot; <span style="color:var(--warning)">Needs Update</span>' : '') + '</span>' + (r.summary ? '<p>' + wikiEscape(r.summary) + '</p>' : '') + '</button>';
      }).join('');
    }, 300);
  };

  document.getElementById('wiki-search-input').addEventListener('input', doSearch);
  document.getElementById('wiki-search-cat').addEventListener('change', doSearch);
  document.getElementById('wiki-search-type').addEventListener('change', doSearch);
  document.getElementById('wiki-search-tag').addEventListener('input', doSearch);
  document.getElementById('wiki-search-pve').addEventListener('change', doSearch);
  document.getElementById('wiki-search-beginner').addEventListener('change', doSearch);
};

window.wikiSearchNavigate = function(slug) {
  wikiCloseOverlay('wiki-search-overlay');
  const navItem = Array.from(document.querySelectorAll('.wiki-nav-item')).find(function(item) { return item.dataset.slug === slug; });
  if (navItem) navItem.click();
};
