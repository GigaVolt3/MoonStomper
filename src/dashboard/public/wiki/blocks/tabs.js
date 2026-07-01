import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiRenderNestedBlocks, createRenderContext } from '../render.js';

registry.register('tabs', {
  label: 'Tabs',
  icon: 'layers',
  category: 'Layout',
  hasChildren: true,
  defaults: { tabs: [{ label: 'Tab 1', blocks: [] }, { label: 'Tab 2', blocks: [] }] },
  render(d, ctx) {
    var tabs = d.tabs || [];
    if (!tabs.length) return '<p class="wiki-muted">No tabs configured.</p>';
    var tabId = 'wiki-tabs-' + ctx.blockIndex + '-' + ctx.path.join('-');
    var childCtx = createRenderContext({
      readOnly: ctx.readOnly,
      depth: ctx.depth,
      maxDepth: ctx.maxDepth,
      path: ctx.path,
      lazy: ctx.depth > 1,
      errorBoundary: true,
    });
    var btns = tabs.map(function(t, i) {
      return '<button class="wiki-tab-btn' + (i === 0 ? ' active' : '') + '" role="tab" aria-selected="' + (i === 0 ? 'true' : 'false') + '" onclick="wikiTabSwitch(\'' + tabId + '\',' + i + ')">' + wikiEscape(t.label || 'Tab ' + (i + 1)) + '</button>';
    }).join('');
    var panels = tabs.map(function(t, i) {
      var content = '';
      if (t.blocks && t.blocks.length) {
        content = wikiRenderNestedBlocks(t.blocks, childCtx);
      } else if (t.content) {
        content = '<p>' + wikiEscape(t.content) + '</p>';
      } else {
        content = '<p class="wiki-muted">Empty tab</p>';
      }
      return '<div class="wiki-tab-panel' + (i === 0 ? ' active' : '') + '" role="tabpanel">' + content + '</div>';
    }).join('');
    return '<div class="wiki-tabs" id="' + tabId + '"><div class="wiki-tab-buttons" role="tablist">' + btns + '</div>' + panels + '</div>';
  },
  editFields(d) {
    var tabs = d.tabs || [];
    return tabs.map(function(t, i) {
      return '<label>Tab ' + (i + 1) + ' Label<input id="wiki-ed-tab-label-' + i + '" class="wiki-input" value="' + wikiEscape(t.label || '') + '"></label>';
    }).join('');
  },
  save(d, h) {
    var tabs = d.tabs || [];
    return { tabs: tabs.map(function(t, i) {
      return { label: h.gl('wiki-ed-tab-label-' + i), blocks: t.blocks || [] };
    }) };
  }
});
