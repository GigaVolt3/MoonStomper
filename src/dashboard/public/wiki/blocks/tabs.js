import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiRenderNestedBlocks, wikiChildContext, wikiNestedInsertPointHTML } from '../render.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.tabs.switch': function (el) {
    window.wikiTabSwitch(el.dataset.tabId, parseInt(el.dataset.tabIndex, 10));
  }
});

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
    var btns = tabs.map(function(t, i) {
      return '<button class="wiki-tab-btn' + (i === 0 ? ' active' : '') + '" role="tab" aria-selected="' + (i === 0 ? 'true' : 'false') + '" data-click="wiki.blocks.tabs.switch" data-tab-id="' + wikiEscape(tabId) + '" data-tab-index="' + i + '">' + wikiEscape(t.label || 'Tab ' + (i + 1)) + '</button>';
    }).join('');
    var panels = tabs.map(function(t, i) {
      var childCtx = wikiChildContext(ctx, 'tabs', i);
      var content = '';
      if (t.blocks && t.blocks.length) {
        content = wikiRenderNestedBlocks(t.blocks, childCtx);
      } else if (t.content) {
        content = '<p>' + wikiEscape(t.content) + '</p>' + (ctx.readOnly ? '' : wikiNestedInsertPointHTML(childCtx, 0));
      } else {
        content = '<p class="wiki-muted">Empty tab</p>' + (ctx.readOnly ? '' : wikiNestedInsertPointHTML(childCtx, 0));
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
