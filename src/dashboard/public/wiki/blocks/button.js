import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.button.prevent-default': function (el, event) { event.preventDefault(); }
});

registry.register('button', {
  label: 'Button',
  icon: 'external-link',
  category: 'Interactive',
  defaults: { text: 'Click Me', url: '', variant: 'primary', size: 'md', newTab: false },
  render(d) {
    var variant = d.variant || 'primary';
    var size = d.size || 'md';
    var cls = 'wiki-btn wiki-btn-' + variant + ' wiki-btn-' + size;
    var target = d.newTab ? ' target="_blank" rel="noopener noreferrer"' : '';
    var href = d.url ? ' href="' + wikiEscape(d.url) + '"' : ' href="#" data-click="wiki.blocks.button.prevent-default"';
    return '<a class="' + cls + '"' + href + target + '>' + wikiEscape(d.text || 'Button') + '</a>';
  },
  editFields(d) {
    return '<label>Text<input id="wiki-ed-text" class="wiki-input" value="' + wikiEscape(d.text || '') + '"></label><label>URL<input id="wiki-ed-url" class="wiki-input" value="' + wikiEscape(d.url || '') + '" placeholder="https://..."></label><label>Variant<select id="wiki-ed-variant"><option value="primary"' + (d.variant==='primary'||!d.variant?' selected':'') + '>Primary</option><option value="secondary"' + (d.variant==='secondary'?' selected':'') + '>Secondary</option><option value="danger"' + (d.variant==='danger'?' selected':'') + '>Danger</option><option value="ghost"' + (d.variant==='ghost'?' selected':'') + '>Ghost</option></select></label><label>Size<select id="wiki-ed-size"><option value="sm"' + (d.size==='sm'?' selected':'') + '>Small</option><option value="md"' + (d.size==='md'||!d.size?' selected':'') + '>Medium</option><option value="lg"' + (d.size==='lg'?' selected':'') + '>Large</option></select></label><label class="wiki-ed-check"><input type="checkbox" id="wiki-ed-new-tab"' + (d.newTab ? ' checked' : '') + '> Open in new tab</label>';
  },
  save(d, h) {
    return { text: h.gl('wiki-ed-text') || 'Button', url: h.gl('wiki-ed-url'), variant: h.gl('wiki-ed-variant') || 'primary', size: h.gl('wiki-ed-size') || 'md', newTab: document.getElementById('wiki-ed-new-tab')?.checked || false };
  }
});
