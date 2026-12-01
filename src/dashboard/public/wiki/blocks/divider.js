import { registry } from './registry.js';

registry.register('divider', {
  label: 'Divider',
  icon: 'minus',
  category: 'Content',
  defaults: { style: 'line' },
  render(d) {
    var style = d.style || 'line';
    if (style === 'dots') return '<div class="wiki-divider wiki-divider-dots">\u00b7 \u00b7 \u00b7</div>';
    if (style === 'gradient') return '<div class="wiki-divider wiki-divider-gradient"></div>';
    return '<hr class="wiki-divider">';
  },
  editFields(d) {
    return '<label>Style<select id="wiki-ed-style"><option value="line"' + (d.style==='line'||!d.style?' selected':'') + '>Line</option><option value="dots"' + (d.style==='dots'?' selected':'') + '>Dots</option><option value="gradient"' + (d.style==='gradient'?' selected':'') + '>Gradient</option></select></label>';
  },
  save(d, h) {
    return { style: h.gl('wiki-ed-style') || 'line' };
  }
});
