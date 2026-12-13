import { registry } from './registry.js';
import { wikiEscape, wikiInlineText } from '../helpers.js';

// W9: bullet list blocks used by the Flutter renderer and legacy content.
// The canonical type is "list"; "bullet_list" migrates to it.
registry.register('list', {
  label: 'Bullet list',
  icon: 'list',
  category: 'Content',
  defaults: { items: ['First point', 'Second point'] },
  render(d) {
    var items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) return '<p class="wiki-muted">Empty list.</p>';
    var html = items.map(function (item) {
      var text = item && typeof item === 'object'
        ? (item.text || item.content || '')
        : item;
      return '<li>' + wikiInlineText(String(text || '')) + '</li>';
    }).join('');
    return '<ul class="wiki-list">' + html + '</ul>';
  },
  editFields(d) {
    var items = Array.isArray(d.items) ? d.items : [];
    var value = items.map(function (item) {
      var text = item && typeof item === 'object' ? (item.text || item.content || '') : item;
      return text;
    }).join('\n');
    return '<label>Items (one per line)<textarea id="wiki-ed-list-items" class="wiki-input wiki-textarea" rows="5">' + wikiEscape(value) + '</textarea></label>';
  },
  save(d, h) {
    var raw = h.gl('wiki-ed-list-items') || '';
    return {
      items: raw.split('\n').map(function (line) { return line.trim(); }).filter(Boolean)
    };
  }
});
