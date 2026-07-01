import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiRenderNestedBlocks, createRenderContext } from '../render.js';

registry.register('card', {
  label: 'Card',
  icon: 'credit-card',
  category: 'Layout',
  hasChildren: true,
  defaults: { title: '', blocks: [], padding: '16px', background: '', border: '1px solid var(--border-color, #333)', borderRadius: '12px' },
  render(d, ctx) {
    var childCtx = createRenderContext({
      readOnly: ctx.readOnly,
      depth: ctx.depth,
      maxDepth: ctx.maxDepth,
      path: ctx.path,
      lazy: ctx.depth > 1,
      errorBoundary: true,
    });
    var style = 'padding:' + wikiEscape(d.padding || '16px') + ';';
    if (d.background) style += 'background:' + wikiEscape(d.background) + ';';
    if (d.border) style += 'border:' + wikiEscape(d.border) + ';';
    if (d.borderRadius) style += 'border-radius:' + wikiEscape(d.borderRadius) + ';';
    var html = '<div class="wiki-card" style="' + style + '">';
    if (d.title) html += '<h3 class="wiki-card-title">' + wikiEscape(d.title) + '</h3>';
    if (d.blocks && d.blocks.length) {
      html += wikiRenderNestedBlocks(d.blocks, childCtx);
    } else {
      html += '<p class="wiki-muted">Empty card</p>';
    }
    return html + '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title || '') + '"></label><label>Padding<input id="wiki-ed-padding" class="wiki-input" value="' + wikiEscape(d.padding || '16px') + '"></label><label>Background<input id="wiki-ed-background" class="wiki-input" value="' + wikiEscape(d.background || '') + '"></label><label>Border<input id="wiki-ed-border" class="wiki-input" value="' + wikiEscape(d.border || '1px solid var(--border-color, #333)') + '"></label><label>Border Radius<input id="wiki-ed-border-radius" class="wiki-input" value="' + wikiEscape(d.borderRadius || '12px') + '"></label>';
  },
  save(d, h) {
    return {
      title: h.gl('wiki-ed-title'),
      padding: h.gl('wiki-ed-padding') || '16px',
      background: h.gl('wiki-ed-background'),
      border: h.gl('wiki-ed-border') || '1px solid var(--border-color, #333)',
      borderRadius: h.gl('wiki-ed-border-radius') || '12px',
      blocks: d.blocks || []
    };
  }
});
