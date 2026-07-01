import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('callout', {
  label: 'Callout',
  icon: 'info',
  category: 'Callouts',
  defaults: { title: '', content: '', variant: 'info' },
  render(d) {
    var variant = d.variant || 'info';
    var icons = { info: '\u2139\ufe0f', tip: '\ud83d\udca1', warning: '\u26a0\ufe0f', danger: '\ud83d\udea8', note: '\ud83d\udcdd' };
    var icon = icons[variant] || icons.info;
    var cls = 'wiki-callout wiki-callout-' + variant;
    return '<div class="' + cls + '"><div class="wiki-callout-header">' + icon + (d.title ? ' ' + wikiEscape(d.title) : '') + '</div>' + (d.content ? '<div class="wiki-callout-body">' + wikiEscape(d.content) + '</div>' : '') + '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title||'') + '"></label><label>Content<textarea id="wiki-ed-content" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.content||'') + '</textarea></label><label>Variant<select id="wiki-ed-variant"><option value="info"' + (d.variant==='info'||!d.variant?' selected':'') + '>Info</option><option value="tip"' + (d.variant==='tip'?' selected':'') + '>Tip</option><option value="warning"' + (d.variant==='warning'?' selected':'') + '>Warning</option><option value="danger"' + (d.variant==='danger'?' selected':'') + '>Danger</option><option value="note"' + (d.variant==='note'?' selected':'') + '>Note</option></select></label>';
  },
  save(d, h) {
    return { title: h.gl('wiki-ed-title'), content: h.gl('wiki-ed-content'), variant: h.gl('wiki-ed-variant') || 'info' };
  }
});
