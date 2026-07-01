import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiRenderNestedBlocks, createRenderContext } from '../render.js';

registry.register('container', {
  label: 'Container',
  icon: 'square',
  category: 'Layout',
  hasChildren: true,
  defaults: { blocks: [], padding: '16px', background: '', borderRadius: '8px', maxWidth: '' },
  render(d, ctx) {
    var childCtx = createRenderContext({
      readOnly: ctx.readOnly,
      depth: ctx.depth,
      maxDepth: ctx.maxDepth,
      path: ctx.path,
      lazy: ctx.depth > 1,
      errorBoundary: true,
    });
    var style = '';
    if (d.padding) style += 'padding:' + wikiEscape(d.padding) + ';';
    if (d.background) style += 'background:' + wikiEscape(d.background) + ';';
    if (d.borderRadius) style += 'border-radius:' + wikiEscape(d.borderRadius) + ';';
    if (d.maxWidth) style += 'max-width:' + wikiEscape(d.maxWidth) + ';margin:0 auto;';
    var html = '<div class="wiki-container" style="' + style + '">';
    if (d.blocks && d.blocks.length) {
      html += wikiRenderNestedBlocks(d.blocks, childCtx);
    } else {
      html += '<p class="wiki-muted">Empty container</p>';
    }
    return html + '</div>';
  },
  editFields(d) {
    return '<label>Padding<input id="wiki-ed-padding" class="wiki-input" value="' + wikiEscape(d.padding || '16px') + '"></label><label>Background<input id="wiki-ed-background" class="wiki-input" value="' + wikiEscape(d.background || '') + '" placeholder="e.g. rgba(0,0,0,0.1)"></label><label>Border Radius<input id="wiki-ed-border-radius" class="wiki-input" value="' + wikiEscape(d.borderRadius || '8px') + '"></label><label>Max Width<input id="wiki-ed-max-width" class="wiki-input" value="' + wikiEscape(d.maxWidth || '') + '" placeholder="e.g. 800px"></label>';
  },
  save(d, h) {
    return {
      padding: h.gl('wiki-ed-padding') || '16px',
      background: h.gl('wiki-ed-background'),
      borderRadius: h.gl('wiki-ed-border-radius') || '8px',
      maxWidth: h.gl('wiki-ed-max-width'),
      blocks: d.blocks || []
    };
  }
});
