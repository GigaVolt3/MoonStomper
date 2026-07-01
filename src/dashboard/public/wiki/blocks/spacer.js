import { registry } from './registry.js';

registry.register('spacer', {
  label: 'Spacer',
  icon: 'move-vertical',
  category: 'Layout',
  defaults: { height: '24px' },
  render(d) {
    var h = d.height || '24px';
    return '<div class="wiki-spacer" style="height:' + h + ';"></div>';
  },
  editFields(d) {
    return '<label>Height<input id="wiki-ed-height" class="wiki-input" value="' + (d.height || '24px') + '" placeholder="e.g. 24px, 2rem"></label>';
  },
  save(d, h) {
    return { height: h.gl('wiki-ed-height') || '24px' };
  }
});
