import { registry } from './registry.js';
import { wikiSmartRender } from '../smart-render.js';
import { wikiEscape, wikiSanitizeHtml } from '../helpers.js';

registry.register('markdown', {
  label: 'Markdown',
  icon: 'file-text',
  category: 'Content',
  defaults: { content: '# Markdown\n\nEnter markdown content...' },
  render(d) {
    if (window.marked?.parse) {
      let md = wikiSanitizeHtml(window.marked.parse(d.content || ''));
      const div = document.createElement('div');
      div.innerHTML = md;
      div.querySelectorAll('table').forEach(function(t) { t.classList.add('wiki-table'); var w = document.createElement('div'); w.className = 'wiki-table-wrap'; t.parentNode.insertBefore(w, t); w.appendChild(t); });
      return '<div class="wiki-markdown-block">' + div.innerHTML + '</div>';
    }
    return wikiSmartRender(d.content || '');
  },
  editFields(d) {
    return '<label>Markdown<textarea id="wiki-ed-content" class="wiki-input wiki-textarea wiki-ed-markdown" rows="8">' + wikiEscape(d.content||'') + '</textarea></label>';
  },
  save(d, h) {
    return { content: h.gl('wiki-ed-content') };
  }
});
