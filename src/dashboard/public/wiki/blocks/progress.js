import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('progress', {
  label: 'Progress Bar',
  icon: 'activity',
  category: 'Data',
  defaults: { value: 50, max: 100, label: '', color: '' },
  render(d) {
    var val = d.value || 0;
    var max = d.max || 100;
    var pct = Math.min(100, Math.max(0, (val / max) * 100));
    var color = d.color ? 'background:' + wikiEscape(d.color) : '';
    return '<div class="wiki-progress"><div class="wiki-progress-header">' + (d.label ? '<span>' + wikiEscape(d.label) + '</span>' : '') + '<span>' + val + '/' + max + '</span></div><div class="wiki-progress-bar"><div class="wiki-progress-fill" style="width:' + pct + '%;' + color + '"></div></div></div>';
  },
  editFields(d) {
    return '<label>Label<input id="wiki-ed-label" class="wiki-input" value="' + wikiEscape(d.label||'') + '"></label><label>Value<input id="wiki-ed-value" class="wiki-input" type="number" value="' + (d.value || 0) + '"></label><label>Max<input id="wiki-ed-max" class="wiki-input" type="number" value="' + (d.max || 100) + '"></label><label>Color<input id="wiki-ed-color" class="wiki-input" value="' + wikiEscape(d.color||'') + '" placeholder="var(--color-indigo-400)"></label>';
  },
  save(d, h) {
    return { label: h.gl('wiki-ed-label'), value: parseInt(h.g('wiki-ed-value')) || 0, max: parseInt(h.g('wiki-ed-max')) || 100, color: h.gl('wiki-ed-color') };
  }
});
