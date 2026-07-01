import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('quote', {
  label: 'Quote',
  icon: 'quote',
  category: 'Content',
  defaults: { text: '', attribution: '' },
  render(d) {
    var text = d.text || '';
    if (!text) text = '<span class="wiki-muted" style="font-style:italic;opacity:0.5;">Click to add quote text...</span>';
    else text = wikiEscape(text);
    return '<blockquote class="wiki-blockquote"><p>' + text + '</p>' + (d.attribution ? '<footer>\u2014 ' + wikiEscape(d.attribution) + '</footer>' : '') + '</blockquote>';
  },
  editFields(d) {
    return '<label>Quote Text<textarea id="wiki-ed-text" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.text||'') + '</textarea></label><label>Attribution<input id="wiki-ed-attribution" class="wiki-input" value="' + wikiEscape(d.attribution||'') + '"></label>';
  },
  save(d, h) {
    return { text: h.gl('wiki-ed-text'), attribution: h.gl('wiki-ed-attribution') };
  }
});
