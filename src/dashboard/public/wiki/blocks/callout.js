import { registry } from './registry.js';
import { wikiEscape, wikiRenderRichText } from '../helpers.js';

registry.register('callout', {
  label: 'Callout',
  icon: 'info',
  category: 'Callouts',
  defaults: { title: '', content: '', variant: 'info' },
  render(d) {
    var variant = d.variant || 'info';
    var icons = { info: 'ℹ️', tip: '💡', warning: '⚠️', danger: '🚨', note: '📝' };
    var icon = icons[variant] || icons.info;
    var cls = 'wiki-callout wiki-callout-' + variant;
    return '<div class="' + cls + '">' +
      '<div class="wiki-callout-icon">' + icon + '</div>' +
      '<div class="wiki-callout-text">' +
        (d.title ? '<strong>' + wikiEscape(d.title) + '</strong>' : '') +
        (d.content ? '<div class="wiki-callout-body">' + wikiRenderRichText(d.content) + '</div>' : '') +
      '</div>' +
    '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title||'') + '"></label><label>Content<textarea id="wiki-ed-content" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.content||'') + '</textarea></label><label>Variant<select id="wiki-ed-variant"><option value="info"' + (d.variant==='info'||!d.variant?' selected':'') + '>Info</option><option value="tip"' + (d.variant==='tip'?' selected':'') + '>Tip</option><option value="warning"' + (d.variant==='warning'?' selected':'') + '>Warning</option><option value="danger"' + (d.variant==='danger'?' selected':'') + '>Danger</option><option value="note"' + (d.variant==='note'?' selected':'') + '>Note</option></select></label>';
  },
  save(d, h) {
    return { title: h.gl('wiki-ed-title'), content: h.gl('wiki-ed-content'), variant: h.gl('wiki-ed-variant') || 'info' };
  }
});
