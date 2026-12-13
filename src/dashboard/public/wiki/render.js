import { registry } from './blocks/registry.js';
import { wikiEscape } from './helpers.js';
import { delegate } from '../js/delegated.js';




delegate('click', {
  'wiki.render.insert-nested': (el, event) => {
    if (event) event.stopPropagation();
    window.wikiInsertAtPointNested(el);
  },
  'wiki.render.insert': (el, event) => {
    if (event) event.stopPropagation();
    window.wikiInsertAtPoint(parseInt(el.dataset.insertIndex, 10));
  },
  'wiki.render.edit-block': (el) => {
    window.wikiEditBlock(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.edit-block-from-button': (el) => {
    window.wikiEditBlockFromButton(el, parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.delete-block': (el) => {
    window.wikiDeleteBlock(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.delete-block-from-button': (el) => {
    window.wikiDeleteBlockFromButton(el, parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.attach-block': (el) => {
    window.wikiAttachBlock(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.detach-block': (el) => {
    window.wikiDetachBlock(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.cycle-width': (el) => {
    window.cycleBlockWidth(parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.mobile-cancel': (el, event) => {
    if (event) event.stopPropagation();
    window.wikiCancelMobilePicker(event, parseInt(el.dataset.blockIndex, 10));
  },
  'wiki.render.mobile-replace': (el, event) => {
    if (event) event.stopPropagation();
    window.wikiReplaceMobilePicker(event, parseInt(el.dataset.blockIndex, 10), el.dataset.blockType);
  },
});

var ICON_MAP = {
  heading: '#', type: 'T', 'file-text': '\uD83D\uDCC4', quote: '\uD83D\uDCAC', minus: '\u2014',
  'thumbs-up': '\uD83D\uDC4D', code: '</>', 'check-square': '\u2705', 'eye-off': '\uD83D\uDC41',
  'git-branch': '\u2447', image: '\uD83D\uDDBC', video: '\uD83C\uDFAC', grid: '\u229E',
  monitor: '\uD83D\uDDA5', table: '\u23B6', 'bar-chart-2': '\uD83D\uDCCA', columns: '\u2630',
  activity: '\uD83D\uDCC8', hash: '#', zap: '\u26A1', shield: '\uD83D\uDEE1',
  'alert-triangle': '\u26A0', info: '\u2139', layers: '\uD83D\uDCD1', 'chevrons-down': '\u2304',
  square: '\u25A2', 'credit-card': '\uD83D\uDCB3', 'move-vertical': '\u2195', layout: '\u25A3',
  'external-link': '\u2197', spacer: '\u2B1C', hero: '\uD83C\uDFC6', button: '\uD83D\uDD18',
  progress: '\uD83D\uDCCA', 'stat-card': '\uD83D\uDCCB', 'skill-card': '\u2694\uFE0F',
  'build-card': '\uD83D\uDD27', 'gear-card': '\u2699\uFE0F', 'patch-note': '\uD83D\uDCDD',
  callout: '\uD83D\uDCA1', warning: '\u26A0\uFE0F', 'pros-cons': '\u2696\uFE0F',
  timeline: '\uD83D\uDCC5', spoiler: '\uD83D\uDD0D', markdown: 'M\u2193',
  embed: '\uD83D\uDD17', accordion: '\u2261', tabs: '\uD83D\uDCD1',
  container: '\u25A3', card: '\uD83C\uDCCF', 'code-block': '</>', 'stat_table': '\uD83D\uDCCA',
  'comparison_table': '\uD83D\uDD2D'
};

function wikiBlockIcon(type) {
  var def = registry.meta(type);
  var icon = def ? (def.icon || '') : '';
  return ICON_MAP[icon] || icon || '?';
}

var RENDER_CONTEXT = null;

export function createRenderContext(opts) {
  return {
    readOnly: opts.readOnly !== false,
    depth: opts.depth || 0,
    maxDepth: opts.maxDepth || 10,
    path: opts.path || [],
    container: opts.container || [],
    renderBlock: opts.renderBlock || wikiRenderBlock,
    renderBlocks: opts.renderBlocks || wikiRenderBlocks,
    errorBoundary: opts.errorBoundary !== false,
    lazy: opts.lazy || false,
    onRender: opts.onRender || null,
    blockIndex: opts.blockIndex || 0,
  };
}

export function wikiChildContext(ctx, key, item) {
  return createRenderContext({
    readOnly: ctx.readOnly,
    depth: ctx.depth,
    maxDepth: ctx.maxDepth,
    path: ctx.path,
    container: (ctx.container || []).concat([{ b: ctx.blockIndex, k: key, i: item }]),
    lazy: ctx.depth > 1,
    errorBoundary: true,
  });
}

var INSERT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

export function wikiNestedInsertPointHTML(ctx, index) {
  var attr = wikiEscape(JSON.stringify(ctx.container || []));
  return '<div class="wiki-insert-point wiki-insert-point-nested" data-nested="1" data-insert-path="' + attr + '" data-insert-index="' + index + '"><button class="wiki-insert-point-btn" data-click="wiki.render.insert-nested" title="Insert block here">' + INSERT_SVG + '</button></div>';
}

export function withRenderContext(ctx, fn) {
  var prev = RENDER_CONTEXT;
  RENDER_CONTEXT = ctx;
  try { return fn(); } finally { RENDER_CONTEXT = prev; }
}

export function getRenderContext() { return RENDER_CONTEXT; }

function wrapErrorBoundary(html, block, idx, ctx) {
  if (!ctx.errorBoundary) return html;
  return '<div class="wiki-block-error-wrap" data-block-index="' + idx + '">' + html + '</div>';
}

function renderError(block, idx, err) {
  console.error('[Wiki] Block render error (' + block.type + '#' + idx + '):', err);
  return '<div class="wiki-block-error" data-block-index="' + idx + '">' +
    '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg>' +
    '<span>Failed to render ' + wikiEscape(block.type) + ' block</span></div>';
}

function makeLazyWrapper(html, idx, ctx) {
  if (!ctx.lazy) return html;
  return '<div class="wiki-lazy-block" data-lazy-block="' + idx + '" data-lazy-depth="' + ctx.depth + '">' +
    '<div class="wiki-lazy-placeholder"><div class="loading-spinner"></div></div>' +
    '<template data-lazy-content>' + html + '</template></div>';
}

export function wikiRenderBlock(block, index, readOnly) {
  var ctx = createRenderContext({ readOnly: readOnly, blockIndex: index });
  return wikiRenderBlockWithContext(block, index, ctx);
}

export function wikiRenderBlockWithContext(block, index, ctx) {
  if (!block || !block.type) return '';
  var idx = index ?? 0;
  var depth = ctx.depth || 0;

  if (depth > ctx.maxDepth) {
    return '<p class="wiki-muted">Max nesting depth reached.</p>';
  }

  var blockCtx = Object.assign({}, ctx, {
    depth: depth + 1,
    path: ctx.path.concat([idx]),
    container: ctx.container || [],
    blockIndex: idx,
  });

  var readOnly = ctx.readOnly;



  var pathAttr = (!readOnly && ctx.container && ctx.container.length) ? ' data-block-path="' + wikiEscape(JSON.stringify(ctx.container)) + '"' : '';
  var dragHandle = readOnly ? '' : '<div class="wiki-block-drag" data-block-index="' + idx + '"' + pathAttr + '><svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8h16M4 16h16"/></svg></div>';
  var editAction = (!readOnly && ctx.container && ctx.container.length) ? 'wiki.render.edit-block-from-button' : 'wiki.render.edit-block';
  var delAction = (!readOnly && ctx.container && ctx.container.length) ? 'wiki.render.delete-block-from-button' : 'wiki.render.delete-block';
  var editBtn = readOnly ? '' : '<button class="wiki-block-edit" data-block-index="' + idx + '"' + pathAttr + ' data-click="' + editAction + '" title="Edit block"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>';
  var delBtn = readOnly ? '' : '<button class="wiki-block-del" data-block-index="' + idx + '"' + pathAttr + ' data-click="' + delAction + '" title="Delete block"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>';
  var isFloating = !readOnly && block.data && block.data.layout && block.data.layout.mode === 'floating';
  var detachBtn = readOnly ? '' : (isFloating
    ? '<button class="wiki-block-attach" data-click="wiki.render.attach-block" data-block-index="' + idx + '" title="Attach to flow"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"/></svg></button>'
    : '<button class="wiki-block-detach" data-click="wiki.render.detach-block" data-block-index="' + idx + '" title="Detach to floating"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"/></svg></button>');
  var widthBtn = readOnly ? '' : '<button class="wiki-block-width-btn" data-click="wiki.render.cycle-width" data-block-index="' + idx + '" title="Cycle width: ' + ((block.data && block.data.customWidth) || 'full') + '"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"/></svg></button>';
  var toolbar = readOnly ? '' : '<div class="wiki-block-toolbar">' + dragHandle + '<div class="wiki-toolbar-divider"></div>' + widthBtn + detachBtn + editBtn + delBtn + '</div>';
  var resizeHandles = '';

  var html = '';
  try {
    html = registry.render(block.type, block.data || {}, blockCtx);
    if (ctx.onRender) ctx.onRender(block, idx, html);
  } catch (err) {
    return renderError(block, idx, err);
  }

  var sizeClass = (block.data && block.data.size && block.data.size !== 'full' && depth <= 1 && !block.data.customWidth) ? ' wiki-block-size-' + block.data.size : '';

  var appClass = '';
  if (block.data && block.data.appearance) {
    if (block.data.appearance.bg) appClass += ' ' + block.data.appearance.bg;
    if (block.data.appearance.border) appClass += ' ' + block.data.appearance.border;
  }

  var layoutStyle = '';
  if (!readOnly && block.data && block.data.layout && block.data.layout.mode === 'floating' && depth <= 1) {
    layoutStyle = ' style="width:100%;max-width:100%;margin:0;"';
  } else if (block.data && block.data.customWidth && depth <= 1) {
    layoutStyle = ' style="max-width:' + wikiEscape(block.data.customWidth) + ';margin-left:auto;margin-right:auto;"';
  }
  var wrapped = '<div class="wiki-block wiki-block-' + block.type + sizeClass + appClass + '" data-block-index="' + idx + '" data-block-type="' + block.type + '" data-block-id="' + (block.id || '') + '" data-block-size="' + (block.data && block.data.customWidth ? 'custom' : (block.data && block.data.size || 'full')) + '"' + layoutStyle + '>' + resizeHandles + toolbar + html + '</div>';
  wrapped = wrapErrorBoundary(wrapped, block, idx, ctx);
  wrapped = makeLazyWrapper(wrapped, idx, ctx);
  return wrapped;
}

export function wikiRenderNestedBlocks(blocks, ctx) {
  if (!blocks || !blocks.length) {
    if (!ctx.readOnly) return wikiNestedInsertPointHTML(ctx, 0);
    return '';
  }
  if (!ctx.readOnly) {
    var out = '';
    var pathJson = wikiEscape(JSON.stringify(ctx.container || []));
    for (var ni = 0; ni < blocks.length; ni++) {
      out += '<div class="wiki-flow-block-dropzone" data-drop-path="' + pathJson + '" data-drop-index="' + ni + '"></div>';
      out += wikiNestedInsertPointHTML(ctx, ni);
      out += wikiRenderBlockWithContext(blocks[ni], ni, ctx);
    }
    out += '<div class="wiki-flow-block-dropzone" data-drop-path="' + pathJson + '" data-drop-index="' + blocks.length + '"></div>';
    out += wikiNestedInsertPointHTML(ctx, blocks.length);
    return out;
  }
  return blocks.map(function(block, i) {
    return wikiRenderBlockWithContext(block, i, ctx);
  }).join('');
}

export function wikiRenderBlocks(blocks, readOnly) {
  if (readOnly === undefined) readOnly = true;
  // W3: one renderer. Edit mode uses this same entry point; the only
  // additions over the published view are the slim per-block toolbar and
  // the insert/drop affordances produced by the flow renderer below.
  if (!readOnly) return wikiRenderFlowEditBlocks(blocks);
  if (!blocks || !blocks.length) return '<p class="wiki-muted">No content yet.</p>';

  var ctx = createRenderContext({ readOnly: readOnly });
  var hasLayout = blocks.some(function(b) {
    if (!b || !b.data || !b.data.layout) return false;
    var l = b.data.layout;
    return l.mode === 'floating' || (l.x != null && l.y != null);
  });

  if (readOnly && hasLayout) {
    var html = '<div class="wiki-canvas wiki-canvas-readonly">';
    var maxBottom = 0;
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      var layout = (block.data && block.data.layout) || {};
      var x = layout.x != null ? layout.x : 0;
      var y = layout.y != null ? layout.y : 0;
      var w = layout.w != null ? layout.w : 760;
      var h = layout.h != null ? layout.h : null;
      var z = layout.z || 0;
      var posStyle = 'position:absolute;left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;z-index:' + z + ';';
      if (h != null && h > 0) posStyle += 'height:' + h + 'px;';
      html += '<div class="wiki-canvas-block" style="' + posStyle + '">' + wikiRenderBlockWithContext(block, i, ctx) + '</div>';
      var bottom = y + (h || 200);
      if (bottom > maxBottom) maxBottom = bottom;
    }
    html += '</div>';
    return html;
  }

  if (readOnly) {
    var sectionStarts = [];
    for (var bi = 0; bi < blocks.length; bi++) {
      if (blocks[bi].type === 'heading') {
        for (var bj = bi + 1; bj < blocks.length; bj++) {
          if (blocks[bj].type !== 'heading' && blocks[bj].type !== 'empty') { sectionStarts.push(bi); break; }
        }
      }
    }
    var sectionStartsSet = {};
    for (var si = 0; si < sectionStarts.length; si++) sectionStartsSet[sectionStarts[si]] = true;
    html = '';
    var open = false;
    for (let bi = 0; bi < blocks.length; bi++) {
      if (sectionStartsSet[bi]) {
        if (open) html += '</div>';
        html += '<div class="wiki-section">';
        open = true;
      }
      html += wikiRenderBlockWithContext(blocks[bi], bi, ctx);
    }
    if (open) html += '</div>';
    return html;
  }
}

// Edit-mode markup for wikiRenderBlocks(blocks, false). Kept as a named
// export for existing importers; new code should call wikiRenderBlocks.
export function wikiRenderFlowEditBlocks(blocks) {
  if (!blocks || !blocks.length) return '<p class="wiki-flow-edit-empty">No content yet. Click "Add Block" to start.</p><div class="wiki-insert-point" data-insert-index="0"><button class="wiki-insert-point-btn" data-click="wiki.render.insert" data-insert-index="0" title="Insert block here"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button></div>';

  var ctx = createRenderContext({ readOnly: false });

  var floatingBlocks = [];
  var flowBlocks = [];
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    var layout = b.data && b.data.layout;
    var isFloating = layout && (layout.mode === 'floating' || (layout.x != null && layout.y != null));
    if (isFloating) {
      if (!layout.mode) layout.mode = 'floating';
      floatingBlocks.push({ block: b, index: i });
    } else {
      flowBlocks.push({ block: b, index: i });
    }
  }

  var sectionStarts = [];
  for (var bi = 0; bi < flowBlocks.length; bi++) {
    if (flowBlocks[bi].block.type === 'heading') {
      for (var bj = bi + 1; bj < flowBlocks.length; bj++) {
        if (flowBlocks[bj].block.type !== 'heading' && flowBlocks[bj].block.type !== 'empty') { sectionStarts.push(bi); break; }
      }
    }
  }
  var sectionStartsSet = {};
  for (var si = 0; si < sectionStarts.length; si++) sectionStartsSet[sectionStarts[si]] = true;

  var html = '';
  var open = false;
  for (var fi = 0; fi < flowBlocks.length; fi++) {
    var entry = flowBlocks[fi];
    var blockIndex = entry.index;
    if (sectionStartsSet[fi]) {
      if (open) html += '</div>';
      html += '<div class="wiki-section">';
      open = true;
    }
    html += '<div class="wiki-insert-point" data-insert-index="' + blockIndex + '"><button class="wiki-insert-point-btn" data-click="wiki.render.insert" data-insert-index="' + blockIndex + '" title="Insert block here"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button></div>';
    if (entry.block.type === '_mobilePicker') {
      var cats = registry.categorized();
      var pickerHtml = '<div class="wiki-mobile-inline-picker" style="padding:16px; background:var(--bg-surface); border:2px dashed var(--accent); border-radius:12px; margin:16px 0;">';
      pickerHtml += '<div style="margin-bottom:12px; font-weight:bold; color:var(--text-primary); display:flex; justify-content:space-between; align-items:center;"><span>Select a block</span><button class="btn btn-secondary btn-sm" data-click="wiki.render.mobile-cancel" data-block-index="' + blockIndex + '" style="padding:4px 8px;">Cancel</button></div>';
      pickerHtml += '<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(110px, 1fr)); gap:4px;">';
      Object.keys(cats).forEach(function(cat) {
        if (cat === 'System') return;
        pickerHtml += '<div style="grid-column:1/-1;font-size:0.7rem;font-weight:600;color:var(--accent,var(--color-indigo-400));text-transform:uppercase;letter-spacing:.05em;padding:8px 2px 2px;margin-top:4px;border-bottom:1px solid var(--border-color,var(--color-neutral-700));">' + wikiEscape(cat) + '</div>';
        cats[cat].forEach(function(b) {
          var label = (b.label||'').replace(/'/g, "\\'").replace(/"/g, '&quot;');
          pickerHtml += '<button class="btn btn-secondary" style="justify-content:flex-start; font-size:0.85rem; padding:8px;" data-click="wiki.render.mobile-replace" data-block-index="' + blockIndex + '" data-block-type="' + wikiEscape(b.type) + '">';
          var mappedIcon = wikiBlockIcon(b.type);
          pickerHtml += '<span style="margin-right:6px;">' + mappedIcon + '</span>' + label;
          pickerHtml += '</button>';
        });
      });
      pickerHtml += '</div></div>';
      html += '<div class="wiki-flow-block-wrap" data-block-index="' + blockIndex + '" data-flow-index="' + fi + '">' + pickerHtml + '</div>';
    } else {
      html += '<div class="wiki-flow-block-wrap" data-block-index="' + blockIndex + '" data-flow-index="' + fi + '">' +
        '<div class="wiki-flow-block-dropzone" data-block-index="' + blockIndex + '" data-drop-position="before"></div>' +
        wikiRenderBlockWithContext(entry.block, blockIndex, ctx) +
        '<div class="wiki-flow-block-dropzone wiki-flow-block-dropzone-after" data-block-index="' + blockIndex + '" data-drop-position="after"></div>' +
        '</div>';
    }
  }
  html += '<div class="wiki-insert-point" data-insert-index="' + (flowBlocks.length > 0 ? flowBlocks[flowBlocks.length - 1].index + 1 : 0) + '"><button class="wiki-insert-point-btn" data-click="wiki.render.insert" data-insert-index="' + (flowBlocks.length > 0 ? flowBlocks[flowBlocks.length - 1].index + 1 : 0) + '" title="Insert block here"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button></div>';
  if (open) html += '</div>';

  if (floatingBlocks.length > 0) {
    for (var fi2 = 0; fi2 < floatingBlocks.length; fi2++) {
      var fEntry = floatingBlocks[fi2];
      var fBlock = fEntry.block;
      var fIdx = fEntry.index;
      const layout = (fBlock.data && fBlock.data.layout) || {};
      var x = layout.x != null ? layout.x : 0;
      var y = layout.y != null ? layout.y : 0;
      var w = layout.w != null ? layout.w : 760;
      var h = layout.h != null ? layout.h : null;
      var z = layout.z || 0;
      var posStyle = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;z-index:' + z + ';';
      if (h != null && h > 0) posStyle += 'height:' + h + 'px;';
      var resizeHandles =
        '<div class="wiki-canvas-resize wiki-canvas-resize-n" data-direction="n"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-ne" data-direction="ne"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-e" data-direction="e"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-se" data-direction="se"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-s" data-direction="s"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-sw" data-direction="sw"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-w" data-direction="w"></div>' +
        '<div class="wiki-canvas-resize wiki-canvas-resize-nw" data-direction="nw"></div>';
      html += '<div class="wiki-canvas-block wiki-floating-block" data-block-index="' + fIdx + '" style="' + posStyle + '">' +
        resizeHandles + wikiRenderBlockWithContext(fBlock, fIdx, ctx) + '</div>';
    }
  }

  return html;
}

export function wikiRenderBlockForEdit(block, index) {
  var ctx = createRenderContext({ readOnly: false, blockIndex: index });
  return wikiRenderBlockWithContext(block, index, ctx);
}

export function wikiInitLazyBlocks(container) {
  if (!container) return;
  var lazyBlocks = container.querySelectorAll('.wiki-lazy-block');
  if (!lazyBlocks.length) return;

  if (!window.IntersectionObserver) {
    lazyBlocks.forEach(function(el) {
      var tpl = el.querySelector('template[data-lazy-content]');
      if (tpl) { el.innerHTML = tpl.innerHTML; el.classList.remove('wiki-lazy-block'); }
    });
    return;
  }

  var observer = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (entry.isIntersecting) {
        var el = entry.target;
        var tpl = el.querySelector('template[data-lazy-content]');
        if (tpl) {
          el.innerHTML = tpl.innerHTML;
          el.classList.remove('wiki-lazy-block');
        }
        observer.unobserve(el);
      }
    });
  }, { rootMargin: '200px' });

  lazyBlocks.forEach(function(el) {




    var rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight + 200 && rect.bottom > -200) {
      var tpl = el.querySelector('template[data-lazy-content]');
      if (tpl) {
        el.innerHTML = tpl.innerHTML;
        el.classList.remove('wiki-lazy-block');
        return;
      }
    }
    observer.observe(el);
  });
}
