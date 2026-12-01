import { registry } from './registry.js';
import { wikiEscape, wikiRenderRichText } from '../helpers.js';

registry.register('warning', {
  label: 'Warning / Callout',
  icon: 'alert-triangle',
  category: 'Callouts',
  defaults: { title: 'Warning', content: 'Important information...', variant: 'warning' },
  render(d) {
    var typeClass = 'wiki-callout-' + (d.variant || 'warning');
    var icons = { warning: '⚠️', info: 'ℹ️', success: '✅', danger: '🚨' };
    var icon = icons[d.variant] || icons.warning;
    return '<div class="wiki-callout ' + typeClass + '">' +
      '<div class="wiki-callout-icon">' + icon + '</div>' +
      '<div class="wiki-callout-text">' +
        (d.title ? '<strong>' + wikiEscape(d.title) + '</strong>' : '') +
        (d.content ? '<div class="wiki-callout-body">' + wikiRenderRichText(d.content) + '</div>' : '') +
      '</div>' +
    '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title||'') + '"></label><label>Content<textarea id="wiki-ed-content" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.content||'') + '</textarea></label><label>Type<select id="wiki-ed-variant"><option value="warning"' + (d.variant==='warning'?' selected':'') + '>Warning</option><option value="info"' + (d.variant==='info'?' selected':'') + '>Info</option><option value="success"' + (d.variant==='success'?' selected':'') + '>Success</option><option value="danger"' + (d.variant==='danger'?' selected':'') + '>Danger</option></select></label>';
  },
  save(d, h) {
    return { title: h.gl('wiki-ed-title'), content: h.gl('wiki-ed-content'), variant: h.gl('wiki-ed-variant') || 'warning' };
  }
});
