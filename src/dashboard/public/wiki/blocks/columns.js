import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiRenderNestedBlocks, createRenderContext } from '../render.js';

registry.register('columns', {
  label: 'Columns',
  icon: 'columns',
  category: 'Layout',
  hasChildren: true,
  defaults: { columns: [{ width: '50%', blocks: [] }, { width: '50%', blocks: [] }] },
  render(d, ctx) {
    var columns = d.columns || [];
    if (!columns.length) return '<div class="wiki-columns"><div class="wiki-column wiki-column-empty">Empty columns</div></div>';
    var childCtx = createRenderContext({
      readOnly: ctx.readOnly,
      depth: ctx.depth,
      maxDepth: ctx.maxDepth,
      path: ctx.path,
      lazy: ctx.depth > 1,
      errorBoundary: true,
    });
    var html = '<div class="wiki-columns">';
    columns.forEach(function(col, ci) {
      var width = col.width || 'auto';
      html += '<div class="wiki-column" style="width:' + wikiEscape(width) + ';" data-column-index="' + ci + '">';
      if (col.blocks && col.blocks.length) {
        html += wikiRenderNestedBlocks(col.blocks, childCtx);
      } else {
        html += '<p class="wiki-muted">Empty column</p>';
      }
      html += '</div>';
    });
    return html + '</div>';
  },
  editFields(d) {
    var columns = d.columns || [];
    return columns.map(function(col, i) {
      return '<label>Column ' + (i + 1) + ' Width<input id="wiki-ed-col-width-' + i + '" class="wiki-input" value="' + wikiEscape(col.width || '50%') + '" placeholder="e.g. 33%, 200px"></label>';
    }).join('');
  },
  save(d, h) {
    var columns = d.columns || [];
    return { columns: columns.map(function(col, i) {
      return { width: h.gl('wiki-ed-col-width-' + i) || '50%', blocks: col.blocks || [] };
    }) };
  }
});
