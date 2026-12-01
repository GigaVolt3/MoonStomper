import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('stat_card', {
  label: 'Stat Card',
  icon: 'hash',
  category: 'Data',
  defaults: { label: '', value: '', icon: '', color: '' },
  render(d) {
    return '<div class="wiki-stat-card-block" style="' + (d.color ? 'border-left: 3px solid ' + wikiEscape(d.color) : '') + '">' +
      (d.icon ? '<span class="wiki-stat-card-icon">' + wikiEscape(d.icon) + '</span>' : '') +
      '<div class="wiki-stat-card-content"><span class="wiki-stat-card-label">' + wikiEscape(d.label || '') + '</span><span class="wiki-stat-card-value">' + wikiEscape(d.value || '') + '</span></div></div>';
  },
  editFields(d) {
    return '<label>Label<input id="wiki-ed-label" class="wiki-input" value="' + wikiEscape(d.label||'') + '"></label><label>Value<input id="wiki-ed-value" class="wiki-input" value="' + wikiEscape(d.value||'') + '"></label><label>Icon<input id="wiki-ed-icon" class="wiki-input" value="' + wikiEscape(d.icon||'') + '" placeholder="e.g. sword, shield"></label><label>Color<input id="wiki-ed-color" class="wiki-input" value="' + wikiEscape(d.color||'') + '" placeholder="var(--color-indigo-400)"></label>';
  },
  save(d, h) {
    return { label: h.gl('wiki-ed-label'), value: h.gl('wiki-ed-value'), icon: h.gl('wiki-ed-icon'), color: h.gl('wiki-ed-color') };
  }
});
