import { registry } from './registry.js';
import { wikiSmartRender } from '../smart-render.js';
import { wikiEscape } from '../helpers.js';

registry.register('text', {
  label: 'Text',
  icon: 'type',
  category: 'Content',
  defaults: { content: 'Enter text content here...', textSize: 'normal' },
  render(d) {
    var size = d.textSize || 'normal';
    var cls = size !== 'normal' ? ' wiki-text-' + wikiEscape(size) : '';
    return '<div class="wiki-text-block' + cls + '">' + wikiSmartRender(d.content || '') + '</div>';
  },
  editFields(d) {
    return '<label>Content<textarea id="wiki-ed-content" class="wiki-input wiki-textarea" rows="4">' + wikiEscape(d.content||'') + '</textarea></label>' +
      '<label>Text Size<select id="wiki-ed-textsize"><option value="small"' + (d.textSize==='small'?' selected':'') + '>Small</option><option value="normal"' + (!d.textSize||d.textSize==='normal'?' selected':'') + '>Normal</option><option value="large"' + (d.textSize==='large'?' selected':'') + '>Large</option><option value="huge"' + (d.textSize==='huge'?' selected':'') + '>Huge</option></select></label>';
  },
  save(d, h) {
    return {
      content: h.gl('wiki-ed-content'),
      textSize: h.gl('wiki-ed-textsize') || 'normal'
    };
  }
});
